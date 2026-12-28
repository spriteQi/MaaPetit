export function evidence(accepted: boolean) {
  return {
    phase: 'finished', acceptedSegments: accepted ? 1 : 0, totalSegments: 1,
    safeErrorCode: null, currentSegment: { index: 1, state: accepted ? 'accepted' : 'rejected' },
  } as const;
}
