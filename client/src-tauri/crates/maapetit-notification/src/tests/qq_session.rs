use super::*;
use crate::qq::{send_qq_bot, QqService};

// Multi-segment mock sessions share the single process-wide QQ token cache.
static MOCK_QQ_SESSION: Mutex<()> = Mutex::new(());

#[test]
fn qq_mock_covers_receipt_and_stops_on_ambiguous_response() {
    let _session = MOCK_QQ_SESSION.lock().unwrap();
    use std::io::Write;
    let cases: &[(&str, u16, &[u8], DeliveryStatus)] = &[
        (
            "receipt",
            200,
            br#"{"id":"mock-id","timestamp":"1710000000"}"#,
            DeliveryStatus::Accepted,
        ),
        ("empty", 200, b"", DeliveryStatus::Unknown),
        ("invalid", 200, b"invalid JSON", DeliveryStatus::Unknown),
        (
            "missing",
            200,
            br#"{"timestamp":1710000000}"#,
            DeliveryStatus::Unknown,
        ),
        ("auth", 401, br#"{"code":11200}"#, DeliveryStatus::Failed),
        ("auth_empty", 401, b"", DeliveryStatus::Failed),
        ("forbidden", 403, b"", DeliveryStatus::Failed),
        (
            "auth_with_invalid_id",
            200,
            br#"{"id":123,"code":"11201"}"#,
            DeliveryStatus::Failed,
        ),
        (
            "friend",
            400,
            br#"{"code":40054004}"#,
            DeliveryStatus::Failed,
        ),
        (
            "friend_after_receipt",
            400,
            br#"{"code":40054004}"#,
            DeliveryStatus::Partial,
        ),
        (
            "conflicting_code",
            200,
            br#"{"id":"mock-id","timestamp":"1710000000","code":0,"retcode":11200}"#,
            DeliveryStatus::Unknown,
        ),
        (
            "malformed_code",
            200,
            br#"{"id":"mock-id","timestamp":"1710000000","code":{}}"#,
            DeliveryStatus::Unknown,
        ),
        (
            "duplicate_code",
            200,
            br#"{"id":"mock-id","timestamp":"1710000000","code":11200,"code":0}"#,
            DeliveryStatus::Unknown,
        ),
        (
            "invalid_utf8",
            200,
            b"{\"id\":\"\xff\",\"timestamp\":\"1710000000\"}",
            DeliveryStatus::Unknown,
        ),
        ("url", 400, br#"{"code":40054010}"#, DeliveryStatus::Failed),
        ("url_after_receipt", 400, br#"{"code":40054010}"#, DeliveryStatus::Partial),
        (
            "duplicate_id",
            401,
            br#"{"id":"a","id":"b","code":401}"#,
            DeliveryStatus::Unknown,
        ),
        (
            "mixed_auth",
            200,
            br#"{"code":401,"errno":12}"#,
            DeliveryStatus::Unknown,
        ),
        (
            "limited_auth",
            429,
            br#"{"code":11200}"#,
            DeliveryStatus::Unknown,
        ),
        (
            "server_auth",
            503,
            br#"{"code":401}"#,
            DeliveryStatus::Unknown,
        ),
        (
            "timeout_auth",
            408,
            br#"{"code":11201}"#,
            DeliveryStatus::Unknown,
        ),
        (
            "redirect_auth",
            302,
            br#"{"code":401}"#,
            DeliveryStatus::Unknown,
        ),
        ("token_failure", 403, b"", DeliveryStatus::Failed),
    ];
    for (markdown, &(case, status, body, expected)) in [false, true]
        .into_iter()
        .flat_map(|md| cases.iter().map(move |case| (md, case)))
    {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let mut token =
                accept_with_timeout(listener.try_clone().unwrap()).expect("token request");
            assert!(read_full_http_request(&mut token).starts_with(b"POST /token "));
            let (token_status, token_body) = if case == "token_failure" {
                (403, "{}")
            } else {
                (200, r#"{"access_token":"mock-token","expires_in":3600}"#)
            };
            write!(token, "HTTP/1.1 {token_status} Mock\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{token_body}", token_body.len()).unwrap();
            drop(token);

            let requests = match expected {
                DeliveryStatus::Accepted | DeliveryStatus::Partial => 2,
                _ if case == "token_failure" => 0,
                _ => 1,
            };
            for index in 0..requests {
                let mut request = accept_with_timeout(listener.try_clone().unwrap())
                    .expect("message request");
                let message = read_full_http_request(&mut request);
                assert!(message.starts_with(b"POST /v2/users/mock-user/messages "));
                let raw = std::str::from_utf8(&message)
                    .unwrap()
                    .split_once("\r\n\r\n")
                    .unwrap()
                    .1;
                let payload: serde_json::Value = serde_json::from_str(raw).unwrap();
                assert_eq!(payload["msg_type"], if markdown { 2 } else { 0 });
                if markdown {
                    let text = payload["markdown"]["content"].as_str().unwrap();
                    assert!(text.encode_utf16().count() <= QQ_MARKDOWN_LIMIT);
                    assert!(text.ends_with(if index == 0 { "first" } else { "second" }));
                    assert!(payload.get("content").is_none());
                }
                let (status, body) = if matches!(case, "friend_after_receipt" | "url_after_receipt") && index == 0 {
                    (
                        200,
                        br#"{"id":"mock-id","timestamp":"1710000000"}"#.as_slice(),
                    )
                } else {
                    (status, body)
                };
                write!(
                    request,
                    "HTTP/1.1 {status} Mock\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                )
                .unwrap();
                request.write_all(body).unwrap();
            }
            listener.set_nonblocking(true).unwrap();
            (listener, case)
        });
        let service = QqService {
            token_url: &format!("{url}/token"),
            api_url: &url,
        };
        let config = NotificationConfig {
            format: markdown.then(|| "markdown".into()),
            qq_markdown: markdown.then(|| format!("{}first\nsecond", "x".repeat(1787))),
            app_id: Some(format!("mock-{case}-{markdown}")),
            app_secret: Some("mock-secret".into()),
            user_openid: Some("mock-user".into()),
            ..delivery_config("qqBot")
        };
        let long_message = "a".repeat(QQ_TEXT_CHUNK_LIMIT + 1);
        // A confirmed receipt advances the batch; ambiguity stops replay and the next segment.
        let content = long_message.as_str();
        let progress = Progress::default();
        run_async(async {
            let result = send_qq_bot(
                &qq::Qq::from(config.clone()),
                "test",
                content,
                Deadline::now() + Duration::from_secs(3),
                &progress,
                false,
                service,
            )
            .await;
            progress.lock().unwrap().finish(result);
        });
        let (listener, case) = server.join().unwrap();
        assert!(
            matches!(listener.accept(), Err(error) if error.kind() == std::io::ErrorKind::WouldBlock)
        );
        let result = progress.lock().unwrap().snapshot(&config.id, &config.kind, false);
        assert_eq!(result.status, expected, "{case}");
        if matches!(case, "friend" | "friend_after_receipt") {
            assert_eq!(result.current_segment.state, SegmentState::Rejected);
            assert!(result.legacy.error.as_deref().unwrap().contains("添加机器人为好友"));
            assert!(matches!(
                result.safe_error_code,
                Some(DeliveryCode::QqRejected)
            ));
        }
        if matches!(case, "url" | "url_after_receipt") {
            assert_eq!(result.current_segment.state, SegmentState::Rejected);
            assert!(result.legacy.error.as_deref().unwrap().contains("40054010"));
            assert!(matches!(
                result.safe_error_code,
                Some(DeliveryCode::QqRejected)
            ));
        }
        if matches!(case, "forbidden" | "auth_empty") {
            assert_eq!(result.current_segment.state, SegmentState::Rejected);
            assert!(matches!(
                result.safe_error_code,
                Some(DeliveryCode::QqRejected)
            ));
        }
        if matches!(
            case,
            "auth"
                | "auth_empty"
                | "auth_with_invalid_id"
                | "conflicting_code"
                | "forbidden"
                | "mixed_auth"
                | "limited_auth"
                | "server_auth"
                | "timeout_auth"
        ) {
            assert!(!qq::has_cached_token());
        }
    }
}

#[test]
fn qq_revocation_during_token_or_first_reply_stops_the_next_submission() {
    let _session = MOCK_QQ_SESSION.lock().unwrap();
    with_notification_host(check_qq_revocation);
}

fn check_qq_revocation(host: &maapetit_config::AppConfigState) {
    use std::io::Write;

    for (stage, expected, index, state) in [
        (
            "token",
            DeliveryStatus::NotAttempted,
            1,
            SegmentState::NotStarted,
        ),
        (
            "accepted",
            DeliveryStatus::Partial,
            2,
            SegmentState::NotStarted,
        ),
        ("lost", DeliveryStatus::Unknown, 1, SegmentState::Unknown),
    ] {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let (progress, active) = revocable_delivery(host);
        let server = std::thread::spawn(move || {
            let reply = |mut stream: std::net::TcpStream, body: &str| {
                write!(
                    stream,
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                )
                .unwrap();
            };
            let mut token = accept_with_timeout(listener.try_clone().unwrap()).unwrap();
            assert!(read_full_http_request(&mut token).starts_with(b"POST /token "));
            if stage == "token" {
                active.store(false, Ordering::SeqCst);
            }
            reply(token, r#"{"access_token":"mock-token","expires_in":3600}"#);
            if stage != "token" {
                let mut first = accept_with_timeout(listener.try_clone().unwrap()).unwrap();
                assert!(read_full_http_request(&mut first)
                    .starts_with(b"POST /v2/users/mock/messages "));
                // The sender cannot observe a receipt until after this revocation.
                active.store(false, Ordering::SeqCst);
                if stage == "accepted" {
                    reply(first, r#"{"id":"mock-id","timestamp":"1710000000"}"#);
                }
            }
            listener.set_nonblocking(true).unwrap();
            listener
        });
        let config = NotificationConfig {
            app_id: Some(format!("mock-revoke-{stage}")),
            app_secret: Some("mock-secret".into()),
            user_openid: Some("mock".into()),
            ..delivery_config("qqBot")
        };
        run_async(async {
            let result = send_qq_bot(
                &qq::Qq::from(config.clone()),
                "test",
                &"a".repeat(QQ_TEXT_CHUNK_LIMIT + 1),
                Deadline::now() + Duration::from_secs(3),
                &progress,
                false,
                QqService {
                    token_url: &format!("{url}/token"),
                    api_url: &url,
                },
            )
            .await;
            progress.lock().unwrap().finish(result);
        });
        let listener = server.join().unwrap();
        assert!(matches!(listener.accept(), Err(e) if e.kind() == std::io::ErrorKind::WouldBlock));
        let result = progress.lock().unwrap().snapshot(&config.id, &config.kind, false);
        assert_eq!(result.status, expected, "{stage}");
        assert_eq!(result.accepted_segments, usize::from(stage == "accepted"));
        assert_eq!(result.current_segment.index, Some(index));
        assert_eq!(result.current_segment.state, state);
    }
}

#[test]
fn token_deadline_leaves_message_unattempted() {
    let _session = MOCK_QQ_SESSION.lock().unwrap();
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let server = std::thread::spawn(move || {
        use std::io::Read;
        let mut socket =
            accept_with_timeout(listener.try_clone().unwrap()).expect("token request");
        assert!(read_full_http_request(&mut socket).starts_with(b"POST /token "));
        socket.set_nonblocking(false).unwrap();
        socket
            .set_read_timeout(Some(Duration::from_secs(3)))
            .unwrap();
        assert_eq!(
            socket.read(&mut [0]).unwrap(),
            0,
            "deadline closes token request"
        );
        listener.set_nonblocking(true).unwrap();
        assert!(
            matches!(listener.accept(), Err(err) if err.kind() == std::io::ErrorKind::WouldBlock)
        );
    });
    let config = NotificationConfig {
        app_id: Some("mock-token-timeout".into()),
        app_secret: Some("mock-secret".into()),
        user_openid: Some("mock-user".into()),
        ..delivery_config("qqBot")
    };
    let progress = Progress::default();
    run_async(async {
        let service = QqService {
            token_url: &format!("{url}/token"),
            api_url: &url,
        };
        let result = send_qq_bot(
            &qq::Qq::from(config.clone()),
            "test",
            "test",
            Deadline::now() + Duration::from_secs(1),
            &progress,
            false,
            service,
        )
        .await;
        progress.lock().unwrap().finish(result);
    });
    server.join().unwrap();
    let result = progress.lock().unwrap().snapshot(&config.id, &config.kind, false);
    assert_eq!(result.status, DeliveryStatus::NotAttempted);
    assert!(matches!(result.phase, DeliveryPhase::Token));
    assert!(matches!(
        result.safe_error_code,
        Some(DeliveryCode::Deadline)
    ));
}

#[test]
fn qq_rotation_and_manual_checks_are_isolated() {
    use std::io::Write;
    let _session = MOCK_QQ_SESSION.lock().unwrap();
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/token", listener.local_addr().unwrap());
    let server = std::thread::spawn(move || {
        for (secret, status) in [
            ("old", 200), ("wrong", 403), ("old", 403), ("offline", 503), ("pair", 200), ("new", 200),
        ] {
            let mut stream = accept_with_timeout(listener.try_clone().unwrap()).unwrap();
            let request = String::from_utf8(read_full_http_request(&mut stream)).unwrap();
            assert!(request.contains(&format!(r#""clientSecret":"{secret}""#)));
            let body = r#"{"access_token":"same-token","expires_in":3600}"#;
            write!(stream, "HTTP/1.1 {status} Mock\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
        }
    });
    run_async(async {
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let get = |secret, manual| qq::qq_access_token(&client, &url, "one", secret, manual);
        let old = get("old", false).await.unwrap();
        for (secret, manual) in [("wrong", false), ("old", true)] {
            let error = get(secret, manual).await.unwrap_err();
            assert!(error.rejected);
            assert!(!error.message.contains(secret) && !error.message.contains("same-token"));
        }
        assert!(!get("offline", true).await.unwrap_err().rejected);
        let paired = get("pair", true).await.unwrap();
        assert!(!std::sync::Arc::ptr_eq(&old, &paired));
        assert!(std::sync::Arc::ptr_eq(&old, &get("old", false).await.unwrap()));
        let new = get("new", false).await.unwrap();
        qq_bot_invalidate_token(&old);
        assert!(std::sync::Arc::ptr_eq(&new, &get("new", false).await.unwrap()));
        qq_bot_invalidate_token(&new);
        assert!(!qq::has_cached_token());
    });
    server.join().unwrap();
}

#[test]
fn command_reply_only_allows_recovery_with_clear_evidence() {
    use crate::qq_command_api::{send_reply_to, QqReplyRequest, QqSendFailure};
    use std::io::Write;

    #[derive(Debug, PartialEq)]
    enum Recovery {
        Accepted,
        Refresh,
        Fallback,
        Stop,
    }
    use Recovery::*;

    for (http, body, expected) in [
        (200, r#"{"id":"m","timestamp":1}"#, Accepted),
        (200, r#"{"code":40054004}"#, Fallback),
        (403, r#"{"code":"11200"}"#, Refresh),
        (401, "", Refresh),
        (400, r#"{"id":"m","code":40054004}"#, Stop),
        (200, r#"{"id":"m","code":401}"#, Stop),
        (400, r#"{"code":1,"errno":2}"#, Stop),
        (401, r#"{"id":"a","id":"b","code":401}"#, Stop),
        (429, r#"{"code":11201}"#, Stop),
        (503, r#"{"code":401}"#, Stop),
        (403, "private fixture", Stop),
        (400, "truncated", Stop),
    ] {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let mut socket = accept_with_timeout(listener.try_clone().unwrap()).unwrap();
            let request = read_full_http_request(&mut socket);
            assert!(request.starts_with(b"POST /v2/users/mock%2Fuser/messages "));
            let len = body.len() + usize::from(body == "truncated");
            write!(
                socket,
                "HTTP/1.1 {http} Mock\r\nContent-Length: {len}\r\nConnection: close\r\n\r\n{body}"
            )
            .unwrap();
            listener
        });
        let token = std::sync::Arc::from("mock-token");
        let reply = run_async(send_reply_to(
            QqReplyRequest {
                token: &token,
                app_id: "mock-app",
                openid: "mock/user",
                msg_id: Some("original"),
                seq: 1,
                content: "",
                markdown: Some("sample"),
                keyboard_rows: None,
            },
            &url,
        ));
        let listener = server.join().unwrap();
        listener.set_nonblocking(true).unwrap();
        assert!(matches!(listener.accept(), Err(e) if e.kind() == std::io::ErrorKind::WouldBlock));
        let actual = match reply {
            Ok(()) => Accepted,
            Err(err) if err.is_auth() => Refresh,
            Err(err) if err.allows_fallback() => Fallback,
            Err(err) => {
                assert!(matches!(err, QqSendFailure::Unknown { .. }));
                assert!(!err.safe_message().contains("private fixture"));
                Stop
            }
        };
        assert_eq!(actual, expected, "HTTP {http} {body}");
    }
}
