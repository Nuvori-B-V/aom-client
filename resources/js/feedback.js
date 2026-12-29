(() => {
    const script = document.currentScript;
    const MARKER = 'data-aom-feedback';
    const MAX_SELECTOR_LENGTH = 500;
    const SCREENSHOT_QUALITY = 0.7;
    const MAX_CONTAINER_ELEMENTS = 2000;
    const FETCH_TIMEOUT = 5000;
    const SCREENSHOT_TIMEOUT = 20000;
    const BLANK_EDGE = 6;
    const BLANK_TOLERANCE = 8;
    const PICK_HINT = 'Klik op het onderdeel waar je feedback over hebt. Esc om te stoppen.';
    const BUSY_HINT = 'Schermafbeelding maken... Esc om te stoppen.';
    const XML_NAME = /^[A-Za-z_][\w.-]*$/;
    const UNAVAILABLE = 'Versturen lukt nu niet. Probeer het later opnieuw.';
    const ERRORS = {
        403: 'Feedback staat uit voor deze omgeving.',
        422: 'Controleer je bericht en probeer het opnieuw.',
        429: 'Je hebt te veel feedback verstuurd. Probeer het later opnieuw.',
    };
    const STROKE = 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
    const CHAT_ICON = `<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" ${STROKE}><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>`;
    const CURSOR_ICON = `<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" ${STROKE}><path d="M4 4l7 17 2.5-7.5L21 11z"/></svg>`;
    const CHECK_ICON = `<svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" ${STROKE} stroke-width="2.5"><path d="M20 6L9 17l-5-5"/></svg>`;
    const AOM_LOGO = '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 30 30"><circle cx="15" cy="15" r="12" fill="none" stroke="currentColor" stroke-width="4"/><circle cx="15" cy="15" r="4.6" fill="#c8432b"/></svg>';

    const create = (tag, className = '', text = '') => {
        const node = document.createElement(tag);
        node.setAttribute(MARKER, '');
        node.className = className;
        node.textContent = text;

        return node;
    };

    const icon = (className, svg) => {
        const node = create('span', className);
        node.innerHTML = svg;

        return node;
    };

    const launcher = create('button', 'aom-fb-launcher', 'Feedback');
    launcher.type = 'button';
    launcher.prepend(icon('aom-fb-icon', CHAT_ICON));
    const hint = create('div', 'aom-fb-hint');
    const hintText = create('span', '', PICK_HINT);
    hint.append(icon('aom-fb-icon', CURSOR_ICON), hintText);
    const highlight = create('div', 'aom-fb-highlight');
    const dialog = create('dialog', 'aom-fb-dialog');
    const content = create('div', 'aom-fb-body');
    const header = create('div');
    header.append(create('h2', 'aom-fb-title', 'Feedback geven'), create('p', 'aom-fb-subtitle', 'Over het onderdeel dat je aanklikte'));
    const shot = create('div', 'aom-fb-shot');
    const preview = create('img');
    preview.alt = 'Schermafbeelding';
    shot.append(preview, create('span', 'aom-fb-badge', 'Schermafbeelding'));
    const field = create('div', 'aom-fb-field');
    const label = create('label', 'aom-fb-label', 'Wat valt je op?');
    label.htmlFor = 'aom-fb-message';
    const message = create('textarea');
    message.id = 'aom-fb-message';
    message.placeholder = 'Bijvoorbeeld: deze knop doet niets als ik erop klik';
    message.maxLength = 5000;
    field.append(label, message);
    const thanks = create('div', 'aom-fb-thanks');
    thanks.append(icon('aom-fb-check', CHECK_ICON), 'Bedankt, je feedback is verstuurd.');
    const error = create('div', 'aom-fb-error');
    const actions = create('div', 'aom-fb-actions');
    const cancel = create('button', '', 'Annuleren');
    cancel.type = 'button';
    const send = create('button', 'aom-fb-primary', 'Versturen');
    send.type = 'button';

    const footer = create('div', 'aom-fb-footer', 'Powered by');
    const brand = create('span', 'aom-fb-brand', 'aom');
    brand.insertAdjacentHTML('afterbegin', AOM_LOGO);
    footer.append(brand);

    actions.append(cancel, send);
    content.append(header, thanks, shot, field, error, actions);
    dialog.append(content, footer);

    let selector = '';
    let screenshot = '';
    let sent = false;
    let attempt = 0;
    let capturing = false;
    let captures = 0;
    let serialize = null;

    const show = (node, visible) => {
        node.style.display = visible ? '' : 'none';
    };

    const showSent = (visible) => {
        sent = visible;
        show(thanks, visible);
        show(header, !visible);
        show(shot, !visible && screenshot !== '');
        show(field, !visible);
        show(cancel, !visible);
        send.textContent = visible ? 'Sluiten' : 'Versturen';
    };

    const pickable = (target) => (target instanceof Element && target.closest(`[${MARKER}]`) === null ? target : null);

    const describe = (target) => {
        const parts = [];

        for (let node = target; node instanceof Element && node !== document.body && node !== document.documentElement; node = node.parentElement) {
            if (node.id) {
                parts.unshift(`#${CSS.escape(node.id)}`);
                break;
            }

            const siblings = Array.from(node.parentElement?.children ?? []).filter((sibling) => sibling.tagName === node.tagName);
            parts.unshift(`${node.tagName.toLowerCase()}:nth-of-type(${siblings.indexOf(node) + 1})`);
        }

        return (parts.join(' > ') || 'body').slice(0, MAX_SELECTOR_LENGTH);
    };

    const stripNonXmlAttributes = (root) => {
        for (const element of [root, ...root.querySelectorAll('*')]) {
            for (const attribute of Array.from(element.attributes)) {
                if (attribute.namespaceURI === null && !XML_NAME.test(attribute.name)) {
                    element.removeAttributeNode(attribute);
                }
            }
        }
    };

    // The red, green, blue and alpha of a computed color, from 0 to 1. Notations such as oklch() are converted by the browser.
    const channelsOf = (color) => {
        const numbers = (text) => (text.match(/-?[\d.]+(?:e-?\d+)?/g) ?? []).map(Number);

        if (color.startsWith('rgb')) {
            const [red, green, blue, alpha = 1] = numbers(color);

            return [red / 255, green / 255, blue / 255, alpha];
        }

        highlight.style.color = `color-mix(in srgb, ${color}, ${color})`;
        const [red, green, blue, alpha = 1] = numbers(getComputedStyle(highlight).color);

        return [red, green, blue, alpha];
    };

    const isDarkPage = () => {
        let brightness = 1;

        for (const element of [document.documentElement, document.body]) {
            const [red, green, blue, alpha] = channelsOf(getComputedStyle(element).backgroundColor);
            brightness = alpha * (0.299 * red + 0.587 * green + 0.114 * blue) + (1 - alpha) * brightness;
        }

        return brightness < 0.5;
    };

    // The library cannot draw attribute names that are not valid in XML, such as @click. Captures can overlap when one is
    // stopped and the next one starts, so only the last one puts the original function back.
    const withXmlAttributes = async (callback) => {
        if (captures++ === 0) {
            const original = XMLSerializer.prototype.serializeToString;
            serialize = original;

            XMLSerializer.prototype.serializeToString = function (node) {
                if (node instanceof Element && !node.isConnected) {
                    stripNonXmlAttributes(node);
                }

                return original.call(this, node);
            };
        }

        try {
            return await callback();
        } finally {
            if (--captures === 0) {
                XMLSerializer.prototype.serializeToString = serialize;
            }
        }
    };

    // The library fills in the image itself. The sources of a picture would only load again, without a time limit.
    const isDrawn = (node) => !(node instanceof Element && node.hasAttribute(MARKER))
        && !(node instanceof HTMLSourceElement && node.parentElement instanceof HTMLPictureElement);

    // A JPEG has no transparency, so the backgrounds behind the element are drawn first.
    const capture = async (target) => {
        const { width, height } = target.getBoundingClientRect();
        const colors = [];

        for (let node = target.parentElement; node !== null; node = node.parentElement) {
            colors.unshift(getComputedStyle(node).backgroundColor);
        }

        const drawing = await withXmlAttributes(() => window.htmlToImage.toCanvas(target, {
            // Read again for every fetch, so the time spent on copying a large element does not count.
            fetchRequestInit: {
                get signal() {
                    return AbortSignal.timeout(FETCH_TIMEOUT);
                },
            },
            filter: isDrawn,
            height: Math.ceil(height),
            onImageErrorHandler: () => {},
            pixelRatio: 1,
            style: { margin: '0' },
            width: Math.ceil(width),
        }));

        const canvas = Object.assign(document.createElement('canvas'), { width: drawing.width, height: drawing.height });
        const context = canvas.getContext('2d');

        for (const color of ['#fff', ...colors]) {
            context.fillStyle = color;
            context.fillRect(0, 0, canvas.width, canvas.height);
        }

        context.drawImage(drawing, 0, 0);

        return canvas;
    };

    // One even color shows nothing. The edge does not count: an empty link can have a border or focus ring.
    const isBlank = (canvas) => {
        const [left, top] = [canvas.width, canvas.height].map((size) => Math.min(BLANK_EDGE, Math.floor(size / 4)));
        const { data } = canvas.getContext('2d').getImageData(left, top, canvas.width - 2 * left, canvas.height - 2 * top);

        return data.every((value, index) => Math.abs(value - data[index % 4]) <= BLANK_TOLERANCE);
    };

    // A shape inside an SVG cannot be drawn on its own, so the whole SVG stands in for it. HTML inside an SVG can.
    const drawable = (element) => (element instanceof SVGElement && element.closest('svg')) || element;

    // An absolute element is laid out in its containing block, which may be further up than its parent. A fixed element
    // is laid out in the window, so its parent says nothing about what is under it.
    const containerOf = (element) => {
        const { position } = getComputedStyle(element);

        return position === 'fixed' ? null : drawable((position === 'absolute' && element.offsetParent) || element.parentElement);
    };

    const areaOf = (element) => {
        const { width, height } = element.getBoundingClientRect();

        return width * height;
    };

    const isScrolled = (element) => (element.scrollTop !== 0 || element.scrollLeft !== 0) && !(element instanceof HTMLInputElement);

    // A container larger than the window would become unreadable, and one with very many elements takes seconds. The
    // library draws scrolled content from the top, so it would show other rows than the user sees.
    const isSuitable = (container, limit) => {
        const elements = Array.from(container.querySelectorAll('*'));

        return areaOf(container) <= limit && elements.length <= MAX_CONTAINER_ELEMENTS && ![container, ...elements].some(isScrolled);
    };

    // A row or card is often made clickable with an empty link on top of it. The user then means what is under the link.
    // So when the screenshot of the picked element shows nothing, the nearest container that does show something is used.
    const screenshotOf = async (picked, isStopped) => {
        const target = drawable(picked);
        const limit = Math.max(window.innerWidth * window.innerHeight, areaOf(target) * 1.1);
        let fallback = '';

        for (let node = target; node !== null && (node === target || (node !== document.body && isSuitable(node, limit))); node = containerOf(node)) {
            const { width, height } = node.getBoundingClientRect();

            // An element with display: contents has no box, and text for screen readers only is kept in one of 1 by 1 pixel.
            if (width <= 1 || height <= 1) {
                continue;
            }

            if (isStopped()) {
                break;
            }

            const canvas = await capture(node).catch(() => null);

            if (canvas === null) {
                continue;
            }

            const image = canvas.toDataURL('image/jpeg', SCREENSHOT_QUALITY);

            if (!isBlank(canvas)) {
                return image;
            }

            fallback ||= image;
        }

        return fallback;
    };

    const csrfHeaders = () => {
        const cookie = document.cookie.match(/(?:^|; )XSRF-TOKEN=([^;]*)/);

        return cookie ? { 'X-XSRF-TOKEN': decodeURIComponent(cookie[1]) } : { 'X-CSRF-TOKEN': script.dataset.csrf };
    };

    const asBlob = (dataUrl) => {
        const [header, data] = dataUrl.split(',');
        const bytes = Uint8Array.from(atob(data), (character) => character.charCodeAt(0));

        return new Blob([bytes], { type: header.slice(header.indexOf(':') + 1, header.indexOf(';')) });
    };

    const onPointerMove = (event) => {
        if (capturing) {
            return;
        }

        const target = pickable(event.target);
        show(highlight, target !== null);

        if (target !== null) {
            const rect = target.getBoundingClientRect();
            Object.assign(highlight.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
        }
    };

    const onClick = (event) => {
        const target = pickable(event.target);

        if (target === null) {
            return;
        }

        event.preventDefault();
        event.stopImmediatePropagation();

        if (!capturing) {
            choose(target);
        }
    };

    const onKeydown = (event) => {
        if (event.key === 'Escape') {
            event.preventDefault();
            stopPicking();
        }
    };

    const listen = (on) => {
        const method = on ? 'addEventListener' : 'removeEventListener';
        document[method]('pointermove', onPointerMove, true);
        document[method]('click', onClick, true);
        document[method]('keydown', onKeydown, true);
    };

    const startPicking = () => {
        hintText.textContent = PICK_HINT;
        show(hint, true);
        listen(true);
    };

    const stopPicking = () => {
        attempt++;
        capturing = false;
        launcher.disabled = false;
        listen(false);
        show(hint, false);
        show(highlight, false);
    };

    // Clicks stay blocked until the dialog opens, so an impatient second click does not follow the link.
    const startCapturing = () => {
        capturing = true;
        launcher.disabled = true;
        hintText.textContent = BUSY_HINT;
        show(highlight, false);

        // Gives the browser time to show the hint before the capture keeps it busy.
        return new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
    };

    const choose = async (target) => {
        const current = ++attempt;
        const isStopped = () => current !== attempt;
        const chosen = describe(target);
        await startCapturing();
        const image = await Promise.race([
            screenshotOf(target, isStopped).catch(() => ''),
            new Promise((resolve) => setTimeout(resolve, SCREENSHOT_TIMEOUT, '')),
        ]);

        if (isStopped()) {
            return;
        }

        stopPicking();
        selector = chosen;
        screenshot = image;
        preview.src = screenshot;
        message.value = '';
        error.textContent = '';
        showSent(false);
        dialog.classList.toggle('aom-fb-dialog-dark', isDarkPage());
        dialog.showModal();
        message.focus();
    };

    const finish = () => {
        dialog.close();
        selector = '';
        screenshot = '';
    };

    const submit = async () => {
        if (sent) {
            finish();

            return;
        }

        if (message.value.trim() === '' || send.disabled) {
            return;
        }

        const body = new FormData();
        body.append('message', message.value.trim());
        body.append('url', window.location.href);
        body.append('selector', selector);
        body.append('viewport', `${window.innerWidth}x${window.innerHeight}`);

        if (screenshot !== '') {
            body.append('screenshot', asBlob(screenshot), 'screenshot.jpg');
        }

        send.disabled = true;
        error.textContent = '';

        try {
            const response = await fetch(script.dataset.endpoint, {
                body,
                credentials: 'same-origin',
                headers: { Accept: 'application/json', ...csrfHeaders() },
                method: 'POST',
            });

            if (!response.ok) {
                throw response.status;
            }

            showSent(true);
        } catch (status) {
            error.textContent = ERRORS[status] ?? UNAVAILABLE;
        } finally {
            send.disabled = false;
        }
    };

    launcher.addEventListener('click', startPicking);
    cancel.addEventListener('click', finish);
    send.addEventListener('click', submit);

    show(hint, false);
    show(highlight, false);
    document.body.append(launcher, hint, highlight, dialog);
})();
