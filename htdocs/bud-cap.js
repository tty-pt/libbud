function parseListenerToken(value) {
	const parts = (value || '').split('@');
	const target = parts[1] || 'node';
	if (target !== 'node' && target !== 'window') return null;
	return {
		rawEvent: value || '',
		event: parts[0] || '',
		target
	};
}

function parseListenerList(value) {
	if (!value) {
		return [];
	}

	return value.split(',').map((entry) => {
		const parts = entry.split(':');
		const token = parseListenerToken(parts[0]);
		if (!token) return null;
		return {
			...token,
			bubbles: parts[1] === '1'
		};
	}).filter((entry) => entry && entry.event.length > 0);
}

function parseNodeId(value) {
	if (!value) {
		return null;
	}

	const id = Number.parseInt(value, 10);
	return Number.isFinite(id) ? id : null;
}

function nodeIdFromComment(text) {
	if (!text) {
		return null;
	}

	const match = text.match(/^\/?bud-(?:text|fragment):(\d+)$/);
	return match ? Number.parseInt(match[1], 10) : null;
}

function isRawComment(text) {
	return text && /^bud-raw:\d+$/.test(text);
}

function sanitizeRawHtml(html) {
	if (!html) {
		return html;
	}
	return html.replace(
	        /<!--\s*\/?bud-(?:text|fragment):\d+\s*-->/g, '<!-- raw -->');
}

function walkNodes(root, visitor) {
	const stack = [root];

	while (stack.length > 0) {
		const node = stack.pop();
		visitor(node);
		if (node && node.childNodes && node.childNodes.length) {
			for (let i = node.childNodes.length - 1; i >= 0; i -= 1) {
				stack.push(node.childNodes[i]);
			}
		}
	}
}

function findTextNode(startComment) {
	let node = startComment ? startComment.nextSibling : null;

	while (node && node.nodeType === Node.COMMENT_NODE) {
		node = node.nextSibling;
	}

	return node && node.nodeType === Node.TEXT_NODE ? node : null;
}

function buildHydrationMap(root, keys = null) {
	const nodes = new Map();

	walkNodes(root, (node) => {
		if (!node) {
			return;
		}

		if (node.nodeType === Node.ELEMENT_NODE) {
			const id = parseNodeId(node.getAttribute('data-bud-id'));
			if (id !== null) {
				nodes.set(id, node);
			}
			const key = node.getAttribute('data-bud-key');
			if (key && keys) {
				keys.set(key, node);
			}
			return;
		}

		if (node.nodeType !== Node.COMMENT_NODE) {
			return;
		}

		const id = nodeIdFromComment(node.textContent || '');
		if (id === null) {
			return;
		}

		const textNode = findTextNode(node);
		if (textNode) {
			nodes.set(id, textNode);
		}
	});

	return nodes;
}

function normalizeOp(op) {
	if (Array.isArray(op)) {
		return {
			op: op[0],
			a: op[1],
			b: op[2],
			c: op[3]
		};
	}

	return op || {};
}

function parseIntOrNull(value) {
	if (value === null || value === undefined || value === '') {
		return null;
	}

	const parsed = Number.parseInt(value, 10);
	return Number.isFinite(parsed) ? parsed : null;
}

function buildControlValue(target) {
	if (!target || target.nodeType !== Node.ELEMENT_NODE) {
		return '';
	}

	const tag = target.tagName.toLowerCase();
	if (tag === 'select') {
		return target.value;
	}
	if (tag === 'input' && target.type === 'checkbox') {
		return target.checked ? '1' : '0';
	}
	if (tag === 'input' || tag === 'textarea') {
		return target.value;
	}

	return target.textContent || '';
}

function buildEventPayload(info, event) {
	if (info.target === 'window' && info.event === 'scroll') {
		const doc = getDocumentForNode(info.node);
		const view = doc && doc.defaultView;
		return String(view ? view.scrollY || view.pageYOffset || 0 : 0);
	}
	if (event && (info.event === 'keydown' || info.event === 'keyup')) {
		const t = event.target;
		if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable ||
		    (typeof t.closest === 'function' && t.closest('[data-bud-terminal]')))) {
			return '';
		}
		return event.key || '';
	}
	if (event && info.event === 'wheel') {
		if (!info.bubbles && typeof event.preventDefault === 'function') {
			event.preventDefault();
		}
		return `${Math.round(event.deltaX || 0)},${Math.round(event.deltaY || 0)},${Math.round(event.deltaMode || 0)}`;
	}
	if (event && (info.event === 'mousedown' || info.event === 'mousemove' || info.event === 'mouseup' ||
	    info.event === 'pointerdown' || info.event === 'pointermove' || info.event === 'pointerup' ||
	    info.event === 'contextmenu')) {
		if ((info.event === 'mousedown' || info.event === 'contextmenu') && !info.bubbles && typeof event.preventDefault === 'function') {
			event.preventDefault();
		}
		const doc = getDocumentForNode(info.node);
		const view = doc && doc.defaultView;
		let vw = view && view.innerWidth ? view.innerWidth : 0;
		let vh = view && view.innerHeight ? view.innerHeight : 0;
		const root = info.root || (info.node && info.node.ownerDocument);
		const holder = root && typeof root.querySelector === 'function' ? root.querySelector('#holder') : null;
		if (holder && holder.clientWidth > 0 && holder.clientHeight > 0) {
			vw = holder.clientWidth;
			vh = holder.clientHeight;
		}
		let wx = -1, wy = -1, ww = 0, wh = 0;
		if ((info.event === 'mousedown' || info.event === 'pointerdown') && info.node && typeof info.node.closest === 'function') {
			const winEl = info.node.closest('[data-bud-persist-key]') || info.node.closest('[data-win-id]:not([data-win-drag])');
			if (winEl && typeof winEl.getBoundingClientRect === 'function') {
				const r = winEl.getBoundingClientRect();
				const isFixed = view && typeof view.getComputedStyle === 'function' && view.getComputedStyle(winEl).position === 'fixed';
				const cEl = isFixed ? null : ((winEl.offsetParent && (!holder || holder.contains(winEl.offsetParent))) ? winEl.offsetParent : holder);
				const cRect = cEl && typeof cEl.getBoundingClientRect === 'function' ? cEl.getBoundingClientRect() : { left: 0, top: 0 };
				if (r && r.width > 0 && r.height > 0) {
					wx = Math.round(r.left - (cRect.left || 0) - (cEl && cEl.clientLeft ? cEl.clientLeft : 0));
					wy = Math.round(r.top - (cRect.top || 0) - (cEl && cEl.clientTop ? cEl.clientTop : 0));
					ww = Math.round(r.width);
					wh = Math.round(r.height);
				}
			}
		}
		return `${Math.round(event.clientX || 0)},${Math.round(event.clientY || 0)},${vw},${vh},${wx},${wy},${ww},${wh},${event.button | 0},${event.buttons | 0}`;
	}
	if (event && info.event === 'click' && info.node && typeof info.node.getAttribute === 'function' && info.node.getAttribute('data-item-ref')) {
		const winEl = typeof info.node.closest === 'function'
			? (info.node.closest('[data-bud-persist-key]') || info.node.closest('[data-win-id]:not([data-win-drag])'))
			: null;
		if (winEl && typeof winEl.getBoundingClientRect === 'function' && typeof info.node.getBoundingClientRect === 'function') {
			const rowRect = info.node.getBoundingClientRect();
			const winRect = winEl.getBoundingClientRect();
			if (rowRect && winRect && winRect.height > 0) {
				return String(Math.round(rowRect.bottom - winRect.top + 4));
			}
		}
	}
	return buildControlValue(event && event.target);
}

function hydratePersistNodes(root, wasm = null, memory = null, dispatchCb = null) {
	if (!root || typeof window === 'undefined' || !window.localStorage) return;
	const list = typeof root.querySelectorAll === 'function' ? root.querySelectorAll('[data-bud-persist-key]') : [];
	for (const el of list) {
		const key = el.getAttribute('data-bud-persist-key');
		if (!key) continue;
		try {
			const raw = window.localStorage.getItem(`bud:layout:${key}`);
			if (!raw) {
				if (el.getAttribute('style')) {
					persistNodeState(el);
				}
				continue;
			}
			const saved = JSON.parse(raw);
			if (saved && typeof saved === 'object') {
				if (typeof saved.style === 'string' && saved.style) {
					el.setAttribute('style', saved.style);
					el.setAttribute('data-bud-persisted-style', saved.style);
				}
				if (typeof saved.class === 'string' && saved.class) {
					el.setAttribute('class', saved.class);
					el.setAttribute('data-bud-persisted-class', saved.class);
				}
				const vStr = `${key}|${saved.style || ''}|${saved.class || ''}`;
				if (typeof dispatchCb === 'function') {
					dispatchCb(0, 'restore-persist', true, vStr);
					continue;
				}
				const dispatchFn = getWasmExport(wasm, ['bud_app_dispatch']);
				const malloc = getWasmExport(wasm, ['malloc']);
				const free = getWasmExport(wasm, ['free']);
				if (dispatchFn && malloc && memory) {
					const nameBytes = new TextEncoder().encode('restore-persist\0');
					const vBytes = new TextEncoder().encode(vStr + '\0');
					const namePtr = malloc(nameBytes.length);
					const vPtr = malloc(vBytes.length);
					if (namePtr && vPtr) {
						new Uint8Array(memory.buffer, namePtr, nameBytes.length).set(nameBytes);
						new Uint8Array(memory.buffer, vPtr, vBytes.length).set(vBytes);
						dispatchFn(0, namePtr, 1, vPtr);
					}
					if (free) {
						if (namePtr) free(namePtr);
						if (vPtr) free(vPtr);
					}
				}
			}
		} catch (_) {}
	}
}

function persistNodeState(node) {
	if (!node || node.nodeType !== Node.ELEMENT_NODE || typeof window === 'undefined' || !window.localStorage) return;
	const key = node.getAttribute('data-bud-persist-key');
	if (!key) return;
	const style = node.getAttribute('style') || '';
	const cls = node.getAttribute('class') || '';
	try {
		if (!style) {
			window.localStorage.removeItem(`bud:layout:${key}`);
			node.removeAttribute('data-bud-persisted-style');
			node.removeAttribute('data-bud-persisted-class');
		} else {
			window.localStorage.setItem(`bud:layout:${key}`, JSON.stringify({ style, class: cls }));
			node.setAttribute('data-bud-persisted-style', style);
			node.setAttribute('data-bud-persisted-class', cls);
		}
	} catch (_) {}
}

function getListenerSpec(node, event) {
	if (!node || node.nodeType !== Node.ELEMENT_NODE) {
		return null;
	}

	const specs = parseListenerList(node.getAttribute('data-bud-on'));
	for (const spec of specs) {
		if (spec.rawEvent === event || spec.event === event) {
			return spec;
		}
	}

	return null;
}

function getDocumentForNode(node) {
	if (!node) {
		if (typeof document !== 'undefined') {
			return document;
		}
		return null;
	}

	if (node.ownerDocument) {
		return node.ownerDocument;
	}

	if (node.nodeType === Node.DOCUMENT_NODE) {
		return node;
	}

	if (typeof document !== 'undefined') {
		return document;
	}

	return null;
}

function clearNodeChildren(node) {
	while (node.firstChild) {
		node.removeChild(node.firstChild);
	}
}

function removeTextWrapper(node, id) {
	const start = node.previousSibling;
	const end = node.nextSibling;
	const startId = start && start.nodeType === Node.COMMENT_NODE ? nodeIdFromComment(start.textContent || '') : null;
	const endId = end && end.nodeType === Node.COMMENT_NODE ? nodeIdFromComment(end.textContent || '') : null;

	if (start && startId === id) {
		start.remove();
	}
	if (end && endId === id) {
		end.remove();
	}
	if (node.parentNode) {
		node.parentNode.removeChild(node);
	}
}

class BudHostBase {
	constructor(root, listenerResolver = null) {
		this.root = root;
		this.listenerResolver = listenerResolver;
		this.rootListeners = new Map();
		this.boundHandlers = new Map();
		this.physicalListeners = [];
		this.keys = new Map();
		this.nodes = buildHydrationMap(root, this.keys);
		this._parentStack = [];
		this._currentParent = root;
		this.autoBindListeners();
	}

	autoBindListeners() {
		for (const [id, node] of this.nodes.entries()) {
			if (node.nodeType === Node.ELEMENT_NODE) {
				const attr = node.getAttribute('data-bud-on');
				if (attr) {
					const list = parseListenerList(attr);
					for (const spec of list) {
						const key = `${id}:${spec.rawEvent}:${spec.bubbles ? 1 : 0}`;
						if (this.boundHandlers.has(key)) continue;
						const handler = this.resolveListener({
							id,
							event: spec.event,
							rawEvent: spec.rawEvent,
							target: spec.target,
							bubbles: spec.bubbles,
							node,
							root: this.root
						});
						if (typeof handler === 'function') {
							this.bind(id, spec.rawEvent, handler, spec.bubbles);
						}
					}
				}
			}
		}
	}

	getNode(id, key = null) {
		if (id !== null && id !== undefined && this.nodes.has(id)) {
			return this.nodes.get(id);
		}
		if (key && this.keys.has(key)) {
			return this.keys.get(key);
		}
		if (key && this.root) {
			const el = this.root.querySelector(`[data-bud-key="${key}"]`);
			if (el) {
				this.keys.set(key, el);
				return el;
			}
		}
		if (id !== null && id !== undefined && this.root) {
			const el = this.root.querySelector(`[data-bud-id="${id}"]`);
			if (el) {
				this.nodes.set(id, el);
				return el;
			}
		}
		return null;
	}

	setNode(id, node, key = null) {
		if (id === null || id === undefined || !node) {
			return;
		}

		this.nodes.set(id, node);
		if (key) {
			this.keys.set(key, node);
		} else if (node.nodeType === Node.ELEMENT_NODE) {
			const k = node.getAttribute('data-bud-key');
			if (k) this.keys.set(k, node);
		}
	}

	clearTrackedNodes() {
		this.clearListeners();
		this.nodes.clear();
		this.keys.clear();
	}

	refreshTrackedSubtree(root) {
		for (const [id, node] of buildHydrationMap(root, this.keys).entries()) {
			this.nodes.set(id, node);
		}
		this.autoBindListeners();
	}

	removeTrackedNode(id) {
		this.unbindNode(id);
		this.nodes.delete(id);
	}

	resolveListener(info) {
		if (typeof this.listenerResolver !== 'function') {
			return null;
		}

		return this.listenerResolver(info);
	}

	bind(id, rawEvent, handler, isBubbling = false) {
		const node = this.getNode(id);
		const spec = parseListenerToken(rawEvent);
		let target;
		let boundHandler;
		let options;
		let record;
		if (!node || !spec || !spec.event || typeof handler !== 'function') {
			return false;
		}

		const key = `${id}:${spec.rawEvent}:${isBubbling ? 1 : 0}`;
		if (this.boundHandlers.has(key)) return true;
		const listenerMap = this.boundHandlers.get(key) || new Map();
		listenerMap.set(handler, true);
		this.boundHandlers.set(key, listenerMap);
		if (spec.target === 'window') {
			const doc = getDocumentForNode(node);
			target = doc && doc.defaultView;
			if (!target) return false;
			record = { id, key, target, event: spec.event, handler: null,
				options: spec.event === 'scroll' ? { passive: true } : false,
				frameId: 0, lastEvent: null };
			boundHandler = handler;
			if (spec.event === 'scroll' || spec.event === 'mousemove' || spec.event === 'pointermove') {
				boundHandler = (event) => {
					record.lastEvent = event;
					if (record.frameId) return;
					record.frameId = target.requestAnimationFrame(() => {
						record.frameId = 0;
						handler(record.lastEvent);
					});
				};
			}
			record.handler = boundHandler;
			target.addEventListener(spec.event, boundHandler, record.options);
			this.physicalListeners.push(record);
			return true;
		}

		if (!isBubbling) {
			const evtOpts = (spec.event === 'wheel') ? { passive: false } : false;
			node.addEventListener(spec.event, handler, evtOpts);
			this.physicalListeners.push({
				id, key, target: node, event: spec.event, handler,
				options: evtOpts, frameId: 0
			});
			return true;
		}

		if (!this.rootListeners.has(spec.event)) {
			const rootHandler = (evt) => {
				const path = typeof evt.composedPath === 'function'
					? evt.composedPath()
					: [evt.target];

				for (const candidate of path) {
					if (!candidate || candidate.nodeType !== Node.ELEMENT_NODE) {
						continue;
					}

					const candidateId = parseNodeId(candidate.getAttribute('data-bud-id'));
					if (candidateId === null) {
						continue;
					}

					const handlers = this.boundHandlers.get(
						`${candidateId}:${spec.rawEvent}:1`);
					if (!handlers) {
						continue;
					}

					for (const fn of handlers.keys()) {
						fn(evt, candidate);
					}
					break;
				}
			};

			this.root.addEventListener(spec.event, rootHandler);
			this.rootListeners.set(spec.event, rootHandler);
			this.physicalListeners.push({
				id: null, key: `root:${spec.event}`, target: this.root,
				event: spec.event, handler: rootHandler, options: false,
				frameId: 0
			});
		}

		return true;
	}

	unbindNode(id) {
		const keep = [];
		for (const record of this.physicalListeners) {
			if (record.id !== id) {
				keep.push(record);
				continue;
			}
			record.target.removeEventListener(
				record.event, record.handler, record.options);
			if (record.frameId && record.target.cancelAnimationFrame)
				record.target.cancelAnimationFrame(record.frameId);
			this.boundHandlers.delete(record.key);
		}
		this.physicalListeners = keep;
	}

	clearListeners() {
		for (const record of this.physicalListeners) {
			record.target.removeEventListener(
				record.event, record.handler, record.options);
			if (record.frameId && record.target.cancelAnimationFrame)
				record.target.cancelAnimationFrame(record.frameId);
		}
		this.physicalListeners.length = 0;
		this.boundHandlers.clear();
		this.rootListeners.clear();
	}

	destroy() {
		this.clearListeners();
		this.nodes.clear();
	}

	clearRoot() {
		if (!this.root) {
			return;
		}

		clearNodeChildren(this.root);
		this.clearTrackedNodes();
	}

	createWrappedText(id, text, parent) {
		const doc = getDocumentForNode(parent || this.root);
		let start;
		let textNode;
		let end;

		if (!doc) {
			return null;
		}

		start = doc.createComment(`bud-text:${id}`);
		textNode = doc.createTextNode(text);
		end = doc.createComment(`/bud-text:${id}`);
		parent.appendChild(start);
		parent.appendChild(textNode);
		parent.appendChild(end);
		this.setNode(id, textNode);
		return textNode;
	}

	removeNode(id) {
		const node = this.getNode(id);
		let textId;

		if (!node) {
			return false;
		}
		this.unbindNode(id);

		if (node.nodeType === Node.TEXT_NODE) {
			removeTextWrapper(node, id);
		} else {
			walkNodes(node, (child) => {
				if (!child) {
					return;
				}
				if (child.nodeType === Node.ELEMENT_NODE) {
					textId = parseNodeId(child.getAttribute('data-bud-id'));
					if (textId !== null) {
						this.unbindNode(textId);
						this.nodes.delete(textId);
					}
					return;
				}
				if (child.nodeType === Node.TEXT_NODE) {
					textId = nodeIdFromComment(child.previousSibling && child.previousSibling.textContent ? child.previousSibling.textContent : '');
					if (textId !== null) {
						this.unbindNode(textId);
						this.nodes.delete(textId);
					}
				}
			});
			node.remove();
		}

		this.nodes.delete(id);
		return true;
	}

	/* A patch that inserts a node names the live element it goes into (op.c);
	 * without it the node would land wherever the previous patch left its
	 * open-element cursor. */
	_parentFromOp(op) {
		const pid = parseIntOrNull(op.c);
		return pid === null ? null : this.getNode(pid);
	}

	applyPatchRecord(op) {
		const current = this.getNode(parseIntOrNull(op.b));
		let node;
		let parent;
		let id;
		let tag;
		let bubbles;
		let handler;

		switch (op.op) {
		case 'patch-clear':
			{
				const rootParent = this.root ? this.root.parentNode : null;
				if (rootParent) {
					rootParent.removeChild(this.root);
				}
				this.clearRoot();
				this._parentStack.length = 0;
				this._currentParent = rootParent || this.root;
				this._rebuilding = true;
			}
			return true;
		case 'patch-open':
			tag = op.a || '';
			id = parseIntOrNull(op.b);
			if (id === null) {
				throw new Error('bud: missing patch node id');
			}
			parent = this._parentFromOp(op) || this._currentParent || this.root;
			while (parent && parent.nodeType !== Node.ELEMENT_NODE && parent.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) {
				parent = parent.parentNode || this.root;
			}
			if (!parent || (parent.nodeType !== Node.ELEMENT_NODE && parent.nodeType !== Node.DOCUMENT_FRAGMENT_NODE)) {
				parent = this.root;
			}
			node = current;
			if (!node || node.nodeType !== Node.ELEMENT_NODE || node.tagName.toLowerCase() !== tag) {
				node = getDocumentForNode(parent).createElement(tag);
				node.setAttribute('data-bud-id', String(id));
				parent.appendChild(node);
				this.setNode(id, node);
			} else {
				if (node.getAttribute('data-bud-id') !== String(id)) {
					node.setAttribute('data-bud-id', String(id));
				}
				if (node.parentNode !== parent && node !== parent && !node.contains(parent)) {
					parent.appendChild(node);
				}
				this.setNode(id, node);
			}
			if (this._rebuilding) {
				this.root = node;
				this._rebuilding = false;
			}
			this._parentStack.push(this._currentParent || this.root);
			this._currentParent = node;
			return true;
		case 'patch-attr':
			id = parseIntOrNull(op.a);
			node = this.getNode(id);
			if (node && node.nodeType === Node.ELEMENT_NODE) {
				const attrName = op.b;
				const attrVal = op.c || '';
				const isBoolProp = (attrName in node && typeof node[attrName] === 'boolean') ||
				                   ['disabled', 'checked', 'selected', 'readonly', 'hidden', 'required', 'open'].includes(attrName);
				if (isBoolProp) {
					if (!attrVal || attrVal === 'false') {
						node.removeAttribute(attrName);
						try { node[attrName] = false; } catch (_) {}
					} else {
						node.setAttribute(attrName, attrVal);
						try { node[attrName] = true; } catch (_) {}
					}
				} else {
					if (node.getAttribute(attrName) !== attrVal) {
						node.setAttribute(attrName, attrVal);
					}
					if (attrName === 'value' && 'value' in node) {
						const doc = getDocumentForNode(node);
						if ((!doc || doc.activeElement !== node) && node.value !== attrVal) {
							try { node.value = attrVal; } catch (_) {}
						}
					}
					if (attrName === 'style' || attrName === 'class') {
						persistNodeState(node);
					}
				}
			}
			return true;
		case 'patch-listener':
			id = parseIntOrNull(op.a);
			node = this.getNode(id);
			if (!node) {
				return true;
			}
			bubbles = op.c === '1';
			{
				const spec = parseListenerToken(op.b);
				handler = this.resolveListener({
				id,
				event: spec.event,
				rawEvent: spec.rawEvent,
				target: spec.target,
				bubbles,
				node,
				root: this.root
				});
			}
			if (typeof handler === 'function') {
				this.bind(id, op.b, handler, bubbles);
			}
			return true;
		case 'patch-text':
			id = parseIntOrNull(op.b);
			if (id === null) {
				throw new Error('bud: missing patch text id');
			}
			parent = this._parentFromOp(op) || this._currentParent || this.root;
			while (parent && parent.nodeType !== Node.ELEMENT_NODE && parent.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) {
				parent = parent.parentNode || this.root;
			}
			if (!parent || (parent.nodeType !== Node.ELEMENT_NODE && parent.nodeType !== Node.DOCUMENT_FRAGMENT_NODE)) {
				parent = this.root;
			}
			node = this.getNode(id);
			if (!node || node.nodeType !== Node.TEXT_NODE) {
				this.createWrappedText(id, op.a || '', parent);
			} else if (node.textContent !== op.a) {
				node.textContent = op.a || '';
			}
			return true;
		case 'patch-raw':
			id = parseIntOrNull(op.b);
			if (id === null) {
				return true;
			}
			parent = this._parentFromOp(op) || this._currentParent || this.root;
			while (parent && parent.nodeType !== Node.ELEMENT_NODE && parent.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) {
				parent = parent.parentNode || this.root;
			}
			if (!parent || (parent.nodeType !== Node.ELEMENT_NODE && parent.nodeType !== Node.DOCUMENT_FRAGMENT_NODE)) {
				parent = this.root;
			}
			if (parent && parent.nodeType === Node.ELEMENT_NODE) {
			const existing = this.getNode(id);
			const doc = getDocumentForNode(parent);

			if (existing && existing.nodeType === Node.COMMENT_NODE) {
				while (existing.nextSibling) {
					existing.nextSibling.remove();
				}
				if (op.a) {
					const tpl = doc.createElement('template');
					tpl.innerHTML = sanitizeRawHtml(op.a);
					parent.insertBefore(tpl.content, null);
				}
			} else {
				const marker = doc.createComment(`bud-raw:${id}`);
				parent.appendChild(marker);
				if (op.a) {
					const tpl = doc.createElement('template');
					tpl.innerHTML = sanitizeRawHtml(op.a);
					parent.insertBefore(tpl.content, null);
				}
				this.setNode(id, marker);
			}
		}
		return true;
		case 'patch-remove':
			id = parseIntOrNull(op.a);
			if (id !== null) {
				this.removeNode(id);
			}
			return true;
		case 'patch-replace':
			id = parseIntOrNull(op.a);
			if (id !== null) {
				node = this.getNode(id);
				if (node && node.parentNode) {
					const tpl = document.createElement('template');
					tpl.innerHTML = op.b || '';
					const newEl = tpl.content.firstElementChild || tpl.content.firstChild;
					if (newEl) {
						this.unbindNode(id);
						if (newEl.nodeType === Node.ELEMENT_NODE && !newEl.hasAttribute('data-bud-id')) {
							newEl.setAttribute('data-bud-id', String(id));
						}
						node.parentNode.replaceChild(newEl, node);
						this.setNode(id, newEl);
						this.refreshTrackedSubtree(newEl);
					} else {
						this.removeNode(id);
					}
				} else {
					this.removeNode(id);
				}
			}
			return true;
		case 'patch-close':
			if (this._currentParent && this._currentParent.nodeType === Node.ELEMENT_NODE) {
				persistNodeState(this._currentParent);
			}
			this._currentParent = this._parentStack.pop() || this.root;
			return true;
		case 'patch-innerhtml':
			id = parseIntOrNull(op.a);
			if (id !== null) {
				node = this.getNode(id);
				if (node && node.nodeType === Node.ELEMENT_NODE) {
					if (node.querySelector && node.querySelector('[data-bud-id]')) {
						walkNodes(node, (child) => {
							if (child === node || child.nodeType !== Node.ELEMENT_NODE)
								return;
							const childId = parseNodeId(child.getAttribute('data-bud-id'));
							if (childId !== null) this.unbindNode(childId);
						});
					}
					const htmlStr = op.b || '';
					node.innerHTML = htmlStr;
					if (htmlStr.includes('data-bud-') || htmlStr.includes('bud-text:') || htmlStr.includes('bud-fragment:')) {
						this.refreshTrackedSubtree(node);
					}
				}
			}
			return true;
		default:
			return false;
		}
	}

	replay(ops) {
		const stack = [];
		let current = null;

		for (const rawOp of ops) {
			const op = normalizeOp(rawOp);
			if (op.op && op.op.startsWith('patch-')) {
				this.applyPatchRecord(op);
				continue;
			}

			switch (op.op) {
			case 'fragment-open':
				current = this.getNode(Number.parseInt(op.a, 10));
				stack.push(current);
				break;
			case 'fragment-close':
				stack.pop();
				current = stack[stack.length - 1] || null;
				break;
			case 'element-open':
				current = this.getNode(Number.parseInt(op.b, 10)) || this.getNode(Number.parseInt(op.c, 10));
				if (!current || current.nodeType !== Node.ELEMENT_NODE) {
					throw new Error(`bud: missing element node for ${op.a}`);
				}
				stack.push(current);
				break;
			case 'attr':
				if (current && current.nodeType === Node.ELEMENT_NODE) {
					if (current.getAttribute(op.a) !== op.b) {
						current.setAttribute(op.a, op.b);
					}
				}
				break;
			case 'listener': {
				const id = Number.parseInt(op.c, 10);
				const node = this.getNode(id);
				if (!node) {
					throw new Error('bud: missing listener node');
				}
				const bubbles = typeof op.b === 'string' && op.b === '1';
				const spec = parseListenerToken(op.a);
				const handler = this.resolveListener({
					id,
					event: spec.event,
					rawEvent: spec.rawEvent,
					target: spec.target,
					bubbles,
					node,
					root: this.root
				});
				if (typeof handler === 'function') {
					this.bind(id, op.a, handler, bubbles);
				}
				break;
			}
			case 'text': {
				const node = this.getNode(Number.parseInt(op.b, 10)) || this.getNode(Number.parseInt(op.c, 10));
				if (!node) {
					throw new Error('bud: missing text node');
				}
				if (node.textContent !== op.a) {
					node.textContent = op.a;
				}
				break;
			}
			case 'element-close':
				stack.pop();
				current = stack[stack.length - 1] || null;
				break;
			default:
				break;
			}
		}

		if (typeof window !== 'undefined' && window.__active_bridges) {
			if (!this._remountScheduled) {
				this._remountScheduled = true;
				const scheduleFn = (typeof queueMicrotask === 'function')
					? queueMicrotask
					: (fn) => setTimeout(fn, 0);
				scheduleFn(() => {
					this._remountScheduled = false;
					if (typeof window !== 'undefined' && window.__active_bridges) {
						for (const b of window.__active_bridges) {
							if (typeof b.mount === 'function') {
								try { b.mount(); } catch (_) {}
							}
						}
					}
				});
			}
		}

		return this;
	}
}

export class BudHydrator extends BudHostBase {
	constructor(root, listenerResolver = null) {
		super(root, listenerResolver);
	}
}

export class BudPatchApplier extends BudHostBase {
	constructor(root, listenerResolver = null) {
		super(root, listenerResolver);
	}

	apply(ops) {
		return this.replay(ops);
	}
}

function getWasmExport(wasm, names) {
	for (const name of names) {
		if (wasm && typeof wasm[name] === 'function') {
			return wasm[name];
		}
	}

	return null;
}

function readWasmString(memory, ptr, len) {
	if (!memory || !ptr || len < 0) {
		return '';
	}

	const view = new Uint8Array(memory.buffer, ptr, len);
	return new TextDecoder('utf-8').decode(view);
}


export class BudWasmBridge {
	constructor(root, wasm = null, listenerResolver = null) {
		this.root = root;
		this.namespace = 'bud';
		this.dispatchExport = 'bud_app_dispatch';
		this.wasm = wasm || null;
		this.memory = this.wasm && this.wasm.memory ? this.wasm.memory : null;
		this.listenerResolver = listenerResolver;
		this.onDispatch = null;
		this.host = new BudPatchApplier(root, (info) => this.resolveListener(info));
		this._debugged = false;
		this._ws = null;
		this._term = null;
	}

	getCanvasMeta(c) {
		if (!c || typeof c.getAttribute !== 'function') return {};
		return {
			id: c.getAttribute('data-bud-id') || '',
			fit: typeof c.hasAttribute === 'function' && c.hasAttribute('data-bud-canvas-fit'),
			webgl: typeof c.hasAttribute === 'function' && c.hasAttribute('data-bud-webgl')
		};
	}

	findCanvas(root, canvasId, fit) {
		if (!root || typeof root.querySelector !== 'function') return null;
		if (canvasId) {
			const byId = root.querySelector(`canvas[data-bud-id="${canvasId}"]`);
			if (byId) return byId;
		}
		return root.querySelector(fit ? 'canvas[data-bud-canvas-fit]' : 'canvas[data-bud-canvas]');
	}

	setDispatcher(fn) {
		this.onDispatch = typeof fn === 'function' ? fn : null;
		return this;
	}

	mount(instance, state) {
		this.wasm = instance;
		this.memory = instance.exports?.memory || instance.memory || this.memory;
		if (this.wasm) {
			this.rescan();
		}
		return this;
	}

	update(slot) {
		this.flush();
		return this;
	}

	unmount(slot) {
		return this;
	}

	emitPatch(op, a, b, c) {
		if (this.host && typeof this.host.replay === 'function') {
			this.host.replay([{ op, a, b, c }]);
		}
	}

	setWasm(wasm) {
		this.wasm = wasm || null;
		this.memory = this.wasm && this.wasm.memory ? this.wasm.memory : null;
		if (this.wasm) {
			this.rescan();
		}
		return this;
	}

	rescan() {
		if (this.host) {
			this.host.autoBindListeners();
		}
		return this;
	}

	setMemory(memory) {
		this.memory = memory || null;
		return this;
	}

	mount() {
		if (this.root && !this._persistHydrated) {
			this._persistHydrated = true;
			hydratePersistNodes(this.root, this.wasm, this.memory, (nodeId, eventName, bubbles, valStr) => {
				this.dispatch(nodeId, eventName, bubbles, valStr);
			});
		}
		const fn = getWasmExport(this.wasm, ['bud_app_mount', 'bud_demo_mount']);
		if (fn) {
			fn();
		}
		if (typeof document !== 'undefined') {
			if (this._docClickListener) {
				document.removeEventListener('click', this._docClickListener);
			}
			this._docClickListener = (evt) => {
				const path = typeof evt.composedPath === 'function' ? evt.composedPath() : [evt.target];
				for (const candidate of path) {
					if (!candidate || candidate.nodeType !== Node.ELEMENT_NODE) continue;
					if (this.root && typeof this.root.contains === 'function' && !this.root.contains(candidate)) continue;
					const action = candidate.getAttribute('data-bud-action') || (candidate.hasAttribute('data-cmd') ? 'cmd' : null);
					if (action) {
						const value = candidate.getAttribute('data-bud-value') || candidate.getAttribute('data-cmd') || '';
						this.dispatch(0, action, true, value);
						evt.stopPropagation();
						return;
					}
				}
			};
			document.addEventListener('click', this._docClickListener);
		}
		return this;
	}

	resolveListener(info) {
		const hasWasmDispatch = Boolean(this.onDispatch || getWasmExport(this.wasm, ['bud_app_dispatch']));
		if (!hasWasmDispatch && typeof this.listenerResolver === 'function') {
			const resolved = this.listenerResolver(info);
			if (typeof resolved === 'function') {
				return resolved;
			}
		}

		return (evt) => {
			if (!info.bubbles && info.target !== 'window' && evt && evt.target && evt.currentTarget && evt.target !== evt.currentTarget) {
				return;
			}
			if (typeof this.onDispatch !== 'function' && !getWasmExport(this.wasm, ['bud_app_dispatch'])) {
				if (typeof this.listenerResolver === 'function') {
					const fn = this.listenerResolver(info);
					if (typeof fn === 'function') fn(evt);
				}
				return;
			}
			const value = buildEventPayload(info, evt);
			this.dispatch(info.id, info.rawEvent || info.event, info.bubbles, value || '');
		};
	}

	makeImports() {
		const bridge = this;

		return {
			__proto__: null,
			bud_host_emit_patch(op_ptr, op_len, a_ptr, a_len, b_ptr, b_len, c_ptr, c_len) {
				const op = readWasmString(bridge.memory, op_ptr, op_len);
				const a = readWasmString(bridge.memory, a_ptr, a_len);
				const b = readWasmString(bridge.memory, b_ptr, b_len);
				const c = readWasmString(bridge.memory, c_ptr, c_len);
				bridge.host.replay([{ op, a, b, c }]);
			},
			bud_host_mark_dirty() {
				bridge.markDirty();
			},
			bud_host_flush() {
				bridge.flush();
			},
			bud_host_log(msg_ptr, msg_len) {
				const msg = readWasmString(bridge.memory, msg_ptr, msg_len);
				console.debug('[wasm]', msg);
			},
			bud_host_fetch(url_ptr, url_len, request_id) {
				const url = readWasmString(bridge.memory, url_ptr, url_len);
				fetch(url)
					.then(async (res) => {
						if (!res.ok) return;
						const malloc = getWasmExport(bridge.wasm, ['malloc']);
						const fn = getWasmExport(bridge.wasm, ['wasm_fetch_callback']);
						if (!malloc || !fn) return;

						const ab = await res.arrayBuffer();
						const bytes = new Uint8Array(ab);
						const data_ptr = malloc(bytes.length + 1);
						if (!data_ptr) return;
						new Uint8Array(bridge.memory.buffer, data_ptr, bytes.length).set(bytes);
						new Uint8Array(bridge.memory.buffer, data_ptr + bytes.length, 1)[0] = 0;

						fn(request_id, data_ptr, bytes.length);
						const freeFn = getWasmExport(bridge.wasm, ['free']);
						if (freeFn) freeFn(data_ptr);
					})
					.catch(err => console.error('bud_host_fetch error:', err));
			},
			bud_host_set_location(url_ptr, url_len) {
				const url = readWasmString(bridge.memory, url_ptr, url_len);
				history.replaceState(null, '', url);
			},
		};
	}

	applyPatchOps(ops) {
		this.host.replay(ops);
		return this;
	}

	hydrate(ops) {
		this.host.replay(ops);
		return this;
	}

	update() {
		const fn = getWasmExport(this.wasm, ['bud_app_update']);
		if (fn) {
			fn();
		}
		return this;
	}

	unmount() {
		const fn = getWasmExport(this.wasm, ['bud_app_unmount']);
		if (fn) {
			fn();
		}
		if (typeof document !== 'undefined' && this._docClickListener) {
			document.removeEventListener('click', this._docClickListener);
			this._docClickListener = null;
		}
		if (this.host) this.host.destroy();
		return this;
	}

	destroy() {
		return this.unmount();
	}

	markDirty() {
		const fn = getWasmExport(this.wasm, ['bud_app_mark_dirty']);
		if (fn) {
			fn();
		}
		return this;
	}

	flush() {
		const fn = getWasmExport(this.wasm, ['bud_app_flush']);
		if (fn) {
			fn();
		}
		return this;
	}

	dispatch(nodeId, eventName, bubbles = true, valueStr = '') {
		if (typeof this.onDispatch === 'function') {
			return this.onDispatch(nodeId, eventName, !!bubbles, valueStr || '');
		}
		const fn = getWasmExport(this.wasm, ['bud_app_dispatch']);
		if (fn) {
			const malloc = getWasmExport(this.wasm, ['malloc']);
			const free = getWasmExport(this.wasm, ['free']);
			let namePtr = 0;
			let valPtr = 0;

			if (malloc && this.memory) {
				const nameBytes = new TextEncoder().encode((eventName || '') + '\0');
				namePtr = malloc(nameBytes.length);
				if (namePtr) {
					new Uint8Array(this.memory.buffer, namePtr, nameBytes.length).set(nameBytes);
				}
				if (valueStr) {
					const valBytes = new TextEncoder().encode(String(valueStr) + '\0');
					valPtr = malloc(valBytes.length);
					if (valPtr) {
						new Uint8Array(this.memory.buffer, valPtr, valBytes.length).set(valBytes);
					}
				}
			}

			const ret = fn(nodeId, namePtr || 0, bubbles ? 1 : 0, valPtr || 0);

			if (free) {
				if (valPtr) free(valPtr);
				if (namePtr) free(namePtr);
			}

			return ret;
		}
		return this._dispatchDomFallback(nodeId, eventName, bubbles, null);
	}

	_dispatchDomFallback(nodeId, eventName, bubbles = true, eventInit = null) {
		if (this._inDomFallback) {
			return false;
		}
		const node = this.host.getNode(nodeId);
		if (!node) {
			return false;
		}

		const event = new Event(eventName, {
			bubbles: !!bubbles,
			cancelable: true
		});
		if (eventInit && typeof eventInit === 'object') {
			const safe = {};
			for (const k of Object.keys(eventInit)) {
				if (k !== 'isTrusted') safe[k] = eventInit[k];
			}
			Object.assign(event, safe);
		}
		this._inDomFallback = true;
		try {
			return node.dispatchEvent(event);
		} finally {
			this._inDomFallback = false;
		}
	}

	dispatchEvent(nodeId, eventName, bubbles = true, eventInit = null) {
		if (typeof eventInit === 'string' || eventInit === null || eventInit === undefined) {
			if (typeof this.onDispatch === 'function' || getWasmExport(this.wasm, ['bud_app_dispatch'])) {
				return this.dispatch(nodeId, eventName, bubbles, eventInit || '');
			}
			return this._dispatchDomFallback(nodeId, eventName, bubbles, null);
		}
		if (typeof eventInit === 'number') {
			if (typeof this.onDispatch === 'function') {
				const str = this.memory ? readWasmCString(this.memory, eventInit) : '';
				return this.onDispatch(nodeId, eventName, !!bubbles, str);
			}
			const fn = getWasmExport(this.wasm, ['bud_app_dispatch']);
			if (fn) {
				const malloc = getWasmExport(this.wasm, ['malloc']);
				const free = getWasmExport(this.wasm, ['free']);
				let namePtr = 0;
				if (malloc && this.memory) {
					const bytes = new TextEncoder().encode((eventName || '') + '\0');
					namePtr = malloc(bytes.length);
					if (namePtr) {
						new Uint8Array(this.memory.buffer, namePtr, bytes.length).set(bytes);
					}
				}
				const ret = fn(nodeId, namePtr || 0, bubbles ? 1 : 0, eventInit || 0);
				if (free && namePtr) free(namePtr);
				return ret;
			}
		}
		return this._dispatchDomFallback(nodeId, eventName, bubbles, eventInit);
	}

	/* ── Tree debugging ── */

	getTreeText() {
		const fn = getWasmExport(this.wasm, ['wasm_get_tree_text']);
		if (fn) {
			const ptr = fn();
			return readWasmCString(this.memory, ptr);
		}
		return '';
	}

	getSource(nodeId) {
		const fn = getWasmExport(this.wasm, ['wasm_get_src']);
		if (fn) {
			const ptr = fn(nodeId);
			return readWasmCString(this.memory, ptr);
		}
		return `(no wasm_get_src export for node ${nodeId})`;
	}

	_parseTreeLine(rawLine) {
		const m = rawLine.match(/^(\s*)id=(\d+) kind=(\w+)(.*)$/);
		if (!m) {
			return null;
		}
		const depth = m[1].length;
		const id = Number.parseInt(m[2], 10);
		const kind = m[3];
		const rest = m[4].trim();
		let tag = '';
		let src = '';
		let text = '';
		const attrs = {};
		const srcMatch = rest.match(/\[(.+?:\d+)\]/);
		if (srcMatch) {
			src = srcMatch[1];
		}
		const tagMatch = rest.match(/^tag=(\S+)/);
		if (tagMatch) {
			tag = tagMatch[1];
		}
		const idMatch = rest.match(/\bid="([^"]+)"/);
		if (idMatch) {
			attrs.id = idMatch[1];
		}
		const classMatch = rest.match(/\bclass="([^"]+)"/);
		if (classMatch) {
			attrs.class = classMatch[1];
		}
		if (kind === 'TEXT') {
			const tmatch = rest.match(/^"([^"]*)"/);
			if (tmatch) {
				text = tmatch[1];
			}
		}
		return { id, kind, tag, attrs, src, text, depth };
	}

	_parseTree(text) {
		const entries = [];
		for (const rawLine of text.split('\n')) {
			if (!rawLine.trim()) {
				continue;
			}
			const parsed = this._parseTreeLine(rawLine);
			if (parsed) {
				entries.push(parsed);
			}
		}
		return entries;
	}

	_buildDomTree() {
		const seen = new Set();
		const entries = [];
		const root = this.host && this.host.root;
		if (!root) {
			return entries;
		}

		const stack = [{ node: root, depth: 0 }];
		while (stack.length > 0) {
			const { node, depth } = stack.pop();
			if (!node) {
				continue;
			}

			if (node.nodeType === Node.ELEMENT_NODE) {
				const id = parseNodeId(
				        node.getAttribute('data-bud-id'));
				if (id !== null && !seen.has(id)) {
					seen.add(id);
					const src = node.getAttribute('data-bud-src') || '(DOM)';
					const tag = node.tagName.toLowerCase();
					const attrs = {};
					const elId = node.getAttribute('id');
					if (elId) {
						attrs.id = elId;
					}
					const elClass = node.getAttribute('class');
					if (elClass) {
						attrs.class = elClass;
					}
					entries.push(
					        { id, kind: 'ELEMENT', tag, attrs, src, depth });
				}
			} else if (node.nodeType === Node.COMMENT_NODE) {
				const commentText = node.textContent || '';
				if (commentText.startsWith('/bud-')) {
					/* skip closing comments */
				} else {
					const id = nodeIdFromComment(commentText);
					if (id !== null && !seen.has(id)) {
						seen.add(id);
						if (commentText.startsWith('bud-text:')) {
							const textNode = findTextNode(node);
							const textContent = textNode
							        ? textNode.textContent.substring(0, 40)
							        : '';
							entries.push(
							        { id, kind: 'TEXT', tag: '', text: textContent, src: '(DOM)', depth });
						} else if (commentText.startsWith('bud-fragment:')) {
							entries.push(
							        { id, kind: 'FRAGMENT', tag: '', src: '(DOM)', depth });
						}
					}
				}
			}

			/* push children (reverse for document order) */
			if (node.childNodes && node.childNodes.length) {
				for (let i = node.childNodes.length - 1; i >= 0; i--) {
					stack.push(
					        { node: node.childNodes[i], depth: depth + 1 });
				}
			}
		}

		return entries;
	}

	dumpTrees() {
		console.log('═══════════════════════════════════════');
		console.log('WASM tree (call wasm_dump_tree via export):');
		const dumpFn = getWasmExport(this.wasm, ['wasm_dump_tree']);
		if (dumpFn) {
			dumpFn();
		} else {
			console.log('(wasm_dump_tree not available)');
		}
		console.log('───────────────────────────────────────');
		console.log('DOM tree (from server-rendered HTML):');
		const domEntries = this._buildDomTree();
		for (const e of domEntries) {
			console.log(`  id=${e.id} ${e.kind}${e.tag ? ' tag=' + e.tag : ''}`);
		}
		console.log('═══════════════════════════════════════');
	}

	_findNextMatchingEntry(entries, startIdx, target, matchAttrs = false) {
		for (let k = startIdx; k < entries.length; k++) {
			const e = entries[k];
			if (e.kind !== target.kind || e.tag !== target.tag) {
				continue;
			}
			if (matchAttrs) {
				if (e.kind === 'ELEMENT') {
					const ea = e.attrs || {};
					const ta = target.attrs || {};
					if (ea.id !== ta.id || ea.class !== ta.class) {
						continue;
					}
				} else if (e.kind === 'TEXT') {
					if (e.text !== target.text) {
						continue;
					}
				}
			}
			return k;
		}
		return -1;
	}

	compareTrees() {
		const wasmText = this.getTreeText();
		const wasmEntries = this._parseTree(wasmText);
		const domEntries = this._buildDomTree();

		const LOOKAHEAD_LIMIT = Math.min(
		        Math.max(wasmEntries.length, domEntries.length), 500);
		let first = null;
		const rawHtmlGaps = [];
		const diff = [];
		let matchRun = 0;
		let matchCount = 0;
		let i = 0, j = 0;

		while (i < wasmEntries.length || j < domEntries.length) {
			const w = wasmEntries[i];
			const d = domEntries[j];

			if (w && d && w.kind === d.kind && w.tag === d.tag) {
				matchRun++;
				matchCount++;
				i++;
				j++;
				continue;
			}

			if (matchRun > 0) {
				diff.push({ type: 'match', count: matchRun });
				matchRun = 0;
			}

			if (w && w.kind === 'RAW_HTML') {
				rawHtmlGaps.push(w.id);
				i++;
				continue;
			}
			if (d && d.kind === 'RAW_HTML') {
				rawHtmlGaps.push(d.id);
				j++;
				continue;
			}

			if (!d) {
				if (!first) first = { id: w.id, wasm: w, dom: null,
				        reason: 'missing_in_dom' };
				diff.push({ type: 'added', entry: w });
				i++;
				continue;
			}

			if (!w) {
				if (!first) first = { id: d.id, wasm: null, dom: d,
				        reason: 'missing_in_wasm' };
				diff.push({ type: 'removed', entry: d });
				j++;
				continue;
			}

			console.debug('WASM lookahead for d:', JSON.stringify(d));
			const wAhead = this._findNextMatchingEntry(
			        wasmEntries, i + 1, d, true);
			console.debug('  wAhead='+wAhead, wAhead>=0 ? JSON.stringify(wasmEntries[wAhead]) : null);
			if (wAhead >= 0 && wAhead - i <= LOOKAHEAD_LIMIT) {
				while (i < wAhead) {
					const ins = wasmEntries[i];
					if (ins.kind === 'RAW_HTML') {
						rawHtmlGaps.push(ins.id);
					} else {
						if (!first) first = { id: ins.id,
						        wasm: ins, dom: null,
						        reason: 'missing_in_dom' };
						diff.push({ type: 'added', entry: ins });
					}
					i++;
				}
				continue;
			}

			console.debug('DOM lookahead for w:', JSON.stringify(w));
			const dAhead = this._findNextMatchingEntry(
			        domEntries, j + 1, w, true);
			console.debug('  dAhead='+dAhead, dAhead>=0 ? JSON.stringify(domEntries[dAhead]) : null);
			if (dAhead >= 0 && dAhead - j <= LOOKAHEAD_LIMIT) {
				while (j < dAhead) {
					const rem = domEntries[j];
					if (!first) first = { id: rem.id,
					        wasm: null, dom: rem,
					        reason: 'missing_in_wasm' };
					diff.push({ type: 'removed', entry: rem });
					j++;
				}
				continue;
			}

			console.debug('MISMATCH FALLTHROUGH: w:', JSON.stringify(w), 'd:', JSON.stringify(d),
			        'wAhead:', wAhead, 'dAhead:', dAhead);
			if (!first) first = { id: w.id, wasm: w, dom: d,
			        reason: 'kind_or_tag_mismatch' };
			diff.push({ type: 'changed', wasm: w, dom: d });
			i++;
			j++;
		}

		if (matchRun > 0) {
			diff.push({ type: 'match', count: matchRun });
		}

		const result = {
		        matched: first === null,
		        wasmCount: wasmEntries.length,
		        domCount: domEntries.length,
		        matchCount,
		        diff,
		        first,
		        rawHtmlGaps,
		        wasmTree: wasmEntries,
		        domTree: domEntries
		};
		return result;
	}

	/* ── Auto-debug banner ── */

		autoDebug() {
		if (this._debugged) return;
		this._debugged = true;
		const result = this.compareTrees();
		if (result.matched) {
			console.info(
			        `WASM/SSR trees match — ${result.wasmCount} nodes`);
		} else {
			let msg =
			        `WASM/SSR mismatch: ${result.wasmCount} WASM vs ${result.domCount} DOM nodes`;
			if (result.rawHtmlGaps.length) {
				msg += ` (+${result.rawHtmlGaps.length} RAW_HTML gaps)`;
			}
			const diffEntryIds = new Set();
			for (const de of result.diff) {
				if (de.type !== 'match') {
					const e = de.entry || de.wasm;
					if (e) diffEntryIds.add(e.id);
				}
			}
			const shownAncestors = new Set();
			let inChunk = false;
			for (const de of result.diff) {
				if (de.type === 'match') {
					inChunk = false;
					continue;
				}
				const entry = de.entry || de.wasm;
				if (!entry) continue;
				const tree = de.type === 'removed' ? result.domTree : result.wasmTree;
				const ancestors = this._getAncestorLevels(entry, tree, 3)
					.filter(a => !diffEntryIds.has(a.id));
				for (const a of ancestors) {
					const key = `${a.depth}:${a.id}`;
					if (!shownAncestors.has(key)) {
						shownAncestors.add(key);
						msg += `\n  ${this._renderEntry(a)}`;
					}
				}
				if (!inChunk) {
					inChunk = true;
					msg += `\n${this._renderEntrySrc(entry)}`;
				}
				msg += `\n  ${this._renderDiffText(de)}`;
			}
			console.error(msg);
		}
		return result;
	}

	_renderEntry(e, { noDepth = false } = {}) {
		const indent = noDepth ? '' : '  '.repeat(e.depth || 0);
		switch (e.kind) {
		case 'ELEMENT':
			{
				let s = `${indent}<${e.tag}`;
				const attrs = e.attrs || {};
				if (attrs.id) {
					s += ` id="${attrs.id}"`;
				}
				if (attrs.class) {
					s += ` class="${attrs.class}"`;
				}
				return s + '>';
			}
		case 'TEXT':
			return `${indent}"${e.text || ''}"`;
		case 'FRAGMENT':
			return `${indent}<!-- fragment -->`;
		case 'RAW_HTML':
			return `${indent}<!-- raw html -->`;
		default:
			return `${indent}${e.kind}`;
		}
	}

	_renderEntrySrc(e) {
		return e && e.src ? `  ${e.src}` : '';
	}

	_renderDiffText(de) {
		switch (de.type) {
		case 'added':
			return `+ ${this._renderEntry(de.entry)}`;
		case 'removed':
			return `- ${this._renderEntry(de.entry)}`;
		case 'changed':
			return `~ ${this._renderEntry(de.wasm)}\n  ~ ${this._renderEntry(de.dom)}`;
		default:
			return '';
		}
	}

	_getAncestorLevels(entry, tree, maxLevels = 3) {
		if (!entry || entry.depth === undefined || entry.depth <= 0) {
			return [];
		}
		const targetId = entry.id;
		const lastAtDepth = {};
		for (const e of tree) {
			if (e.id === targetId) break;
			if (e.depth !== undefined) {
				lastAtDepth[e.depth] = e;
			}
		}
		const startDepth = Math.max(0, entry.depth - maxLevels);
		const chain = [];
		for (let d = startDepth; d < entry.depth; d++) {
			if (lastAtDepth[d]) {
				chain.push(lastAtDepth[d]);
			}
		}
		return chain;
	}

}


/* ── Tree debug helpers ── */

function readWasmCString(memory, ptr) {
	if (!ptr || !memory) {
		return '';
	}
	const view = new Uint8Array(memory.buffer);
	let end = ptr;
	while (end < view.length && view[end] !== 0) {
		end++;
	}
	return new TextDecoder('utf-8').decode(view.slice(ptr, end));
}

export function hydrateBud(root, ops, listenerResolver = null) {
	return new BudHydrator(root, listenerResolver).replay(ops);
}

export function applyBudPatch(root, patchOps, listenerResolver = null) {
	return new BudPatchApplier(root, listenerResolver).apply(patchOps);
}

export function createBudWasmBridge(root, wasm = null, listenerResolver = null) {
	return new BudWasmBridge(root, wasm, listenerResolver);
}

export function createSlotBridge(root, wasm = null, listenerResolver = null) {
	return createBudWasmBridge(root, wasm, listenerResolver);
}

if (typeof window !== 'undefined') {
	const factory = (root) => createBudWasmBridge(root);
	factory.__stele_meta = { slotBridge: true };
	window.__stele_dispatch_export = 'bud_app_dispatch';
	window.__wasm_slot_bridge_factory = factory;
	window.__wasm_capability_registry = window.__wasm_capability_registry || {};
	window.__wasm_capability_registry.bud = factory;
	if (typeof window.registerWasmCapability === 'function') {
		window.registerWasmCapability('bud', factory, { slotBridge: true });
	}
	if (typeof window.registerSlotBridge === 'function') {
		window.registerSlotBridge(factory);
	} else if (window.SteleWasmClient && typeof window.SteleWasmClient.registerBridgeFactory === 'function') {
		window.SteleWasmClient.registerBridgeFactory(factory);
	}
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const SVG_TAGS = new Set(['svg', 'path', 'rect', 'circle', 'line', 'polyline', 'polygon', 'g', 'defs', 'use']);
const BOOL_ATTRS = new Set(['hidden', 'disabled', 'checked', 'readonly', 'autoplay', 'playsinline', 'muted', 'multiple', 'open', 'selected']);

export function createBudDomHost(rootEl, getWasm, opts) {
	const nodes = new Map();
	const elToId = new WeakMap();
	const listeners = new Map();
	let nextHandle = 2;
	nodes.set(1, rootEl);
	if (rootEl && typeof rootEl === 'object') elToId.set(rootEl, 1);

	const getMem = () => {
		const w = typeof getWasm === 'function' ? getWasm() : getWasm;
		return w?.exports?.memory || w?.memory || null;
	};
	const getExp = (name) => {
		const w = typeof getWasm === 'function' ? getWasm() : getWasm;
		return w?.exports?.[name] || w?.[name] || null;
	};

	const pendingUnsynced = [];

	const afterDispatch = () => {
		if (opts && typeof opts.onAfterDispatch === 'function') {
			opts.onAfterDispatch();
		}
		while (pendingUnsynced.length) {
			const f = pendingUnsynced.pop();
			if (f.__budUnsyncedPrev !== undefined) {
				const v = f.__budUnsyncedPrev;
				f.__budUnsyncedPrev = undefined;
				if (f.value !== v) f.value = v;
				f.__budVal = v;
			}
			if (f.__budUnsyncedPrevCheck !== undefined) {
				const c = f.__budUnsyncedPrevCheck;
				f.__budUnsyncedPrevCheck = undefined;
				if (f.checked !== c) f.checked = c;
				f.__budChecked = c;
			}
		}
	};

	const dispatchToWasm = (handlerId, payload, doFlush = true) => {
		const fn = getExp('bud_dom_dispatch');
		const malloc = getExp('malloc');
		const free = getExp('free');
		const mem = getMem();
		if (!fn) return;
		if (!payload || !malloc || !mem) {
			fn(handlerId, 0, 0);
			if (doFlush) afterDispatch();
			return;
		}
		const bytes = new TextEncoder().encode(String(payload));
		const ptr = malloc(bytes.length + 1);
		if (!ptr) {
			fn(handlerId, 0, 0);
			if (doFlush) afterDispatch();
			return;
		}
		const u8 = new Uint8Array(mem.buffer);
		u8.set(bytes, ptr);
		u8[ptr + bytes.length] = 0;
		try {
			fn(handlerId, ptr, bytes.length);
		} finally {
			if (free) free(ptr);
		}
		if (doFlush) afterDispatch();
	};

	const syncContainerFields = (container) => {
		if (!container || typeof container.querySelectorAll !== 'function') return;
		const fields = container.querySelectorAll('input, textarea, select');
		for (const f of fields) {
			const id = elToId.get(f);
			if (!id) continue;
			const map = listeners.get(id);
			if (!map) continue;
			const isCheck = f.type === 'checkbox' || f.type === 'radio';
			const changed = isCheck
				? (f.__budChecked !== undefined && f.checked !== f.__budChecked)
				: (f.__budVal !== undefined && f.value !== f.__budVal);
			if (!changed) continue;
			const rec = map.get('input') || map.get('change');
			if (!rec) continue;
			if (isCheck) {
				if (f.__budUnsyncedPrevCheck === undefined) {
					f.__budUnsyncedPrevCheck = f.__budChecked;
					pendingUnsynced.push(f);
				}
				f.__budChecked = !!f.checked;
			} else {
				if (f.__budUnsyncedPrev === undefined) {
					f.__budUnsyncedPrev = f.__budVal;
					pendingUnsynced.push(f);
				}
				f.__budVal = f.value;
			}
			dispatchToWasm(rec.handlerId, isCheck ? (f.checked ? '1' : '0') : String(f.value), false);
		}
	};

	const extractPayload = (ev) => {
		const t = ev.currentTarget || ev.target;
		if (ev.type === 'keydown' || ev.type === 'keyup') {
			return JSON.stringify({
				key: ev.key || '',
				code: ev.code || '',
				shift: !!ev.shiftKey,
				ctrl: !!(ev.ctrlKey || ev.metaKey),
				alt: !!ev.altKey
			});
		}
		if (t && typeof t === 'object') {
			if (t.type === 'checkbox' || t.type === 'radio') return t.checked ? '1' : '0';
			if ('value' in t && t.value !== undefined) return String(t.value);
		}
		return '';
	};

	const clearNodeListeners = (id) => {
		const node = nodes.get(id);
		const map = listeners.get(id);
		if (node && map) {
			for (const [evt, rec] of map.entries()) {
				node.removeEventListener(evt, rec.fn);
			}
		}
		listeners.delete(id);
	};

	return {
		nodes,
		imports: {
			__proto__: null,
			bud_dom_create_el(tagPtr, tagLen) {
				const tag = readWasmString(getMem(), tagPtr, tagLen);
				const el = SVG_TAGS.has(tag)
					? document.createElementNS(SVG_NS, tag)
					: document.createElement(tag);
				const id = nextHandle++;
				nodes.set(id, el);
				elToId.set(el, id);
				return id;
			},
			bud_dom_create_text(textPtr, textLen) {
				const text = readWasmString(getMem(), textPtr, textLen);
				const tn = document.createTextNode(text);
				const id = nextHandle++;
				nodes.set(id, tn);
				return id;
			},
			bud_dom_set_text(nodeId, textPtr, textLen) {
				const n = nodes.get(nodeId);
				if (n) n.nodeValue = readWasmString(getMem(), textPtr, textLen);
			},
			bud_dom_set_attr(nodeId, namePtr, nameLen, valPtr, valLen) {
				const el = nodes.get(nodeId);
				if (!el || el.nodeType !== 1) return;
				const name = readWasmString(getMem(), namePtr, nameLen);
				const val = readWasmString(getMem(), valPtr, valLen);
				if (BOOL_ATTRS.has(name)) {
					const on = val !== 'false' && val !== '0';
					if (name === 'checked') {
						el.__budChecked = on;
						el.__budUnsyncedPrevCheck = undefined;
					}
					if (name in el) el[name] = on;
					if (on) el.setAttribute(name, '');
					else el.removeAttribute(name);
					return;
				}
				if (name === 'value' && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')) {
					el.__budUnsyncedPrev = undefined;
					if (el.__budVal !== val) {
						el.value = val;
						el.__budVal = val;
					}
					if (el.tagName === 'INPUT') el.setAttribute('value', val);
					return;
				}
				el.setAttribute(name, val);
				if (name === 'value' && el.tagName === 'OPTION' && el.parentNode?.tagName === 'SELECT' && el.parentNode.__budVal !== undefined) {
					el.parentNode.value = el.parentNode.__budVal;
				}
			},
			bud_dom_remove_attr(nodeId, namePtr, nameLen) {
				const el = nodes.get(nodeId);
				if (!el || el.nodeType !== 1) return;
				const name = readWasmString(getMem(), namePtr, nameLen);
				if (BOOL_ATTRS.has(name) && name in el) el[name] = false;
				if (name === 'checked') el.__budChecked = false;
				if (name === 'value') el.__budVal = '';
				el.removeAttribute(name);
			},
			bud_dom_insert_before(parentId, childId, beforeId) {
				const p = nodes.get(parentId);
				const c = nodes.get(childId);
				const b = beforeId ? (nodes.get(beforeId) || null) : null;
				if (p && c) {
					p.insertBefore(c, b);
					if (p.tagName === 'SELECT' && p.__budVal !== undefined) {
						p.value = p.__budVal;
					}
				}
			},
			bud_dom_remove_child(parentId, childId) {
				const p = nodes.get(parentId);
				const c = nodes.get(childId);
				if (p && c && c.parentNode === p) p.removeChild(c);
			},
			bud_dom_destroy_node(nodeId) {
				clearNodeListeners(nodeId);
				const n = nodes.get(nodeId);
				if (n && n.parentNode) n.parentNode.removeChild(n);
				nodes.delete(nodeId);
			},
			bud_dom_set_event(nodeId, evtPtr, evtLen, _bubbles, handlerId) {
				const el = nodes.get(nodeId);
				if (!el) return;
				const evt = readWasmString(getMem(), evtPtr, evtLen);
				let map = listeners.get(nodeId);
				if (!map) {
					map = new Map();
					listeners.set(nodeId, map);
				}
				const prev = map.get(evt);
				if (prev) {
					el.removeEventListener(evt, prev.fn);
					map.delete(evt);
				}
				if (!handlerId) return;
				const fn = (ev) => {
					if (evt === 'submit') {
						ev.preventDefault();
						syncContainerFields(el);
					} else if (evt === 'click' && el.tagName === 'BUTTON') {
						syncContainerFields(el.closest('form') || el.parentElement);
						if (el.type === 'submit' && el.form) {
							const fid = elToId.get(el.form);
							if (fid && listeners.get(fid)?.has('submit')) {
								ev.preventDefault();
							}
						}
					} else if (evt === 'input' || evt === 'change') {
						if (el.type === 'checkbox' || el.type === 'radio') el.__budChecked = !!el.checked;
						else if ('value' in el) el.__budVal = el.value;
					} else if (evt === 'keydown' && el.tagName === 'TEXTAREA' && ev.key === 'Enter' && !ev.shiftKey) {
						ev.preventDefault();
					}
					dispatchToWasm(handlerId, extractPayload(ev));
				};
				el.addEventListener(evt, fn);
				map.set(evt, { fn, handlerId });
			},
			bud_dom_clear_children(parentId) {
				const p = nodes.get(parentId);
				if (p) p.textContent = '';
			}
		}
	};
}

export { buildHydrationMap, parseListenerList };
