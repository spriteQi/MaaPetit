// The default Vitest environment is Node. This fixture supplies the tree mutation and
// event APIs used by ReactDOM so reconciliation can be exercised without a new dependency.
type Listener = (event: WorkbenchEvent) => void;

export class WorkbenchEvent {
  target: WorkbenchNode | null = null;
  defaultPrevented = false;
  propagationStopped = false;
  button = 0;

  constructor(readonly type: string, readonly key = '') {}

  preventDefault() { this.defaultPrevented = true; }
  stopPropagation() { this.propagationStopped = true; }
}

class WorkbenchNode {
  parentNode: WorkbenchNode | null = null;
  childNodes: WorkbenchNode[] = [];
  private listeners: { type: string; callback: Listener; capture: boolean }[] = [];

  constructor(readonly nodeType: number, public ownerDocument: WorkbenchDocument | null) {}

  get firstChild() { return this.childNodes[0] ?? null; }
  get lastChild() { return this.childNodes.at(-1) ?? null; }
  get isConnected(): boolean { return this.nodeType === 9 || Boolean(this.parentNode?.isConnected); }
  get textContent(): string { return this.childNodes.map((child) => child.textContent).join(''); }
  set textContent(value: string) {
    for (const child of [...this.childNodes]) this.removeChild(child);
    if (value) this.appendChild(this.ownerDocument!.createTextNode(value));
  }

  appendChild(child: WorkbenchNode) { return this.insertBefore(child, null); }
  insertBefore(child: WorkbenchNode, before: WorkbenchNode | null) {
    if (child === before) return child;
    child.parentNode?.removeChild(child);
    const index = before ? this.childNodes.indexOf(before) : this.childNodes.length;
    if (index < 0) throw new Error('Reference node is not a child');
    this.childNodes.splice(index, 0, child);
    child.parentNode = this;
    return child;
  }

  removeChild(child: WorkbenchNode) {
    const index = this.childNodes.indexOf(child);
    if (index < 0) throw new Error('Removed node is not a child');
    this.childNodes.splice(index, 1);
    if (child.contains(this.ownerDocument?.activeElement ?? null)) this.ownerDocument!.activeElement = this.ownerDocument!.body;
    child.parentNode = null;
    return child;
  }

  contains(other: WorkbenchNode | null): boolean {
    return other === this || this.childNodes.some((child) => child.contains(other));
  }

  addEventListener(type: string, callback: Listener, capture: boolean | { capture?: boolean } = false) {
    this.listeners.push({ type, callback, capture: typeof capture === 'object' ? !!capture.capture : capture });
  }

  removeEventListener(type: string, callback: Listener) {
    this.listeners = this.listeners.filter((listener) => listener.type !== type || listener.callback !== callback);
  }

  dispatchEvent(event: WorkbenchEvent) {
    event.target = this;
    const path: WorkbenchNode[] = [];
    for (let node: WorkbenchNode | null = this; node; node = node.parentNode) path.push(node);
    const notify = (nodes: WorkbenchNode[], capture: boolean) => {
      for (const node of nodes) {
        if (event.propagationStopped) return;
        for (const listener of node.listeners) {
          if (listener.type === event.type && listener.capture === capture) listener.callback(event);
        }
      }
    };
    notify([...path].reverse(), true);
    notify(path, false);
    return !event.defaultPrevented;
  }
}

class WorkbenchText extends WorkbenchNode {
  constructor(public nodeValue: string, document: WorkbenchDocument) { super(3, document); }
  override get textContent() { return this.nodeValue; }
  override set textContent(value: string) { this.nodeValue = value; }
}

export class WorkbenchElement extends WorkbenchNode {
  readonly namespaceURI: string;
  readonly nodeName: string;
  readonly tagName: string;
  readonly style: Record<string, unknown> & {
    setProperty: (name: string, value: string) => void;
    removeProperty: (name: string) => void;
  } = {
    setProperty(name: string, value: string) {
      this[name] = value;
    },
    removeProperty(name: string) {
      delete this[name];
    },
  };
  readonly attributes = new Map<string, string>();
  private inputValue = '';

  constructor(readonly localName: string, document: WorkbenchDocument, namespace = 'http://www.w3.org/1999/xhtml') {
    super(1, document);
    this.namespaceURI = namespace;
    this.nodeName = this.tagName = localName.toUpperCase();
  }

  get value() { return this.inputValue; }
  set value(value: string) { this.inputValue = String(value); }
  get options() { return this.elements('option'); }
  get tabIndex() { return Number(this.getAttribute('tabindex') ?? 0); }
  matches(selector: string) { return selector === ':disabled' && this.getAttribute('disabled') !== null; }
  get className() { return this.getAttribute('class') ?? ''; }
  getAttribute(name: string) { return this.attributes.get(name) ?? null; }
  setAttribute(name: string, value: string) { this.attributes.set(name, String(value)); }
  setAttributeNS(_namespace: string, name: string, value: string) { this.setAttribute(name, value); }
  removeAttribute(name: string) { this.attributes.delete(name); }
  getClientRects() { return this.isConnected ? [{ width: 1, height: 1 }] : []; }
  clientWidth = 0;
  clientHeight = 0;
  closest(selector: string): WorkbenchElement | null {
    let current: WorkbenchElement | null = this;
    while (current) {
      if (
        (selector === 'dialog[open]' && current.localName === 'dialog' && current.getAttribute('open') !== null)
        || (selector === '.has-background-image' && current.className.split(/\s+/).includes('has-background-image'))
        || (selector === '[data-mp-blocking-modal="true"]' && current.getAttribute('data-mp-blocking-modal') === 'true')
      ) return current;
      current = current.parentNode instanceof WorkbenchElement ? current.parentNode : null;
    }
    return null;
  }
  focus() { this.ownerDocument!.activeElement = this; }

  elements(tag?: string): WorkbenchElement[] {
    return this.childNodes.flatMap((child) => child instanceof WorkbenchElement
      ? [...(!tag || child.localName === tag ? [child] : []), ...child.elements(tag)] : []);
  }

  querySelectorAll() {
    return this.elements().filter((element) =>
      ['button', 'input', 'select', 'textarea', 'a'].includes(element.localName) && !element.getAttribute('disabled'));
  }

  click() { this.dispatchEvent(new WorkbenchEvent('click')); }

  input(value: string) {
    // An input event changes the native value before React sees it.
    this.inputValue = value;
    this.dispatchEvent(new WorkbenchEvent('input'));
  }
}

class WorkbenchDocument extends WorkbenchNode {
  readonly oninput = null;
  readonly defaultView = Object.assign(new EventTarget(), {
    document: this, HTMLIFrameElement: class {}, setInterval, clearInterval,
  });
  readonly documentElement = this.createElement('html');
  readonly body = this.createElement('body');
  activeElement = this.body;

  constructor() {
    super(9, null);
    this.appendChild(this.documentElement);
    this.documentElement.appendChild(this.body);
  }

  createElement(tag: string) { return new WorkbenchElement(tag, this); }
  createElementNS(namespace: string, tag: string) { return new WorkbenchElement(tag, this, namespace); }
  createTextNode(text: string) { return new WorkbenchText(text, this); }
  escape() { this.dispatchEvent(new WorkbenchEvent('keydown', 'Escape')); }
}

export function makeWorkbenchDom() {
  const document = new WorkbenchDocument();
  const frames = new Map<number, FrameRequestCallback>();
  let frameNumber = 0;

  return {
    document,
    scheduleFrame(callback: FrameRequestCallback) {
      const id = ++frameNumber;
      frames.set(id, callback);
      return id;
    },
    cancelFrame(id: number) { frames.delete(id); },
    flushFrames() {
      for (const [id, callback] of [...frames]) {
        frames.delete(id);
        callback(0);
      }
    },
    pendingFrames: () => frames.size,
  };
}
