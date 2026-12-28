(() => {
    const script = document.currentScript;
    const MARKER = 'data-aom-feedback';
    const MAX_SELECTOR_LENGTH = 500;
    const SCREENSHOT_QUALITY = 0.7;
    const MAX_CONTAINER_ELEMENTS = 2000;
    const MEDIA = 'img, svg, canvas, video, iframe, object, embed, input, select, textarea, progress, meter, audio';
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
    const hint = create('div', 'aom-fb-hint', 'Klik op het onderdeel waar je feedback over hebt. Esc om te stoppen.');
    hint.prepend(icon('aom-fb-icon', CURSOR_ICON));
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

    // The alpha is the fourth value in rgba(), and comes after a slash in notations such as oklab() and color().
    const alphaOf = (color) => {
        const alpha = color.match(/^rgba\(.*,([^,]+)\)$|\/([^)]+)\)$/);

        return alpha === null ? Number(color !== 'transparent') : parseFloat(alpha[1] ?? alpha[2]) || 0;
    };

    const isTransparent = (color) => alphaOf(color) === 0;

    // A JPEG has no transparency, so a see-through color is mixed with everything behind it.
    const backgroundOf = (target) => {
        const colors = [];

        for (let node = target; node instanceof Element; node = node.parentElement) {
            colors.unshift(getComputedStyle(node).backgroundColor);
        }

        const context = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d');

        for (const color of ['#fff', ...colors]) {
            context.fillStyle = color;
            context.fillRect(0, 0, 1, 1);
        }

        const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;

        return `rgb(${red}, ${green}, ${blue})`;
    };

    // Text for screen readers only is usually kept in a box of 1 by 1 pixel.
    const hasSize = ({ width, height }) => width > 1 && height > 1;

    const textsOf = (element) => Array.from(element.childNodes).filter((node) => node.nodeType === Node.TEXT_NODE && node.data.trim() !== '');

    const hasText = (element) => textsOf(element).length > 0;

    const hasFrame = (element, style) => {
        const bordered = ['Top', 'Right', 'Bottom', 'Left'].some((side) => parseFloat(style[`border${side}Width`]) > 0 && !isTransparent(style[`border${side}Color`]));

        // Only an inset shadow falls inside the captured box. The click itself gives an element focus, so a focus ring
        // says nothing about its content.
        return bordered || (element !== document.activeElement && style.boxShadow.split(/,(?![^(]*\))/).some((shadow) => (
            shadow.includes('inset') && !isTransparent(shadow.match(/[\w-]+\([^)]*\)/)?.[0] ?? '') && /[1-9]/.test(shadow.replace(/[\w-]+\([^)]*\)/, ''))
        )));
    };

    const isInvisible = (style) => style.visibility !== 'visible' || parseFloat(style.opacity) === 0;

    // The size of a pseudo-element with its padding and border, or NaN when it is inline and has no size of its own.
    const lengthOf = (style, size, sides) => sides.reduce(
        (total, side) => total + (style.boxSizing === 'border-box' ? 0 : parseFloat(style[`padding${side}`]) + parseFloat(style[`border${side}Width`])),
        parseFloat(style[size]),
    );

    // Icon fonts and many spinners are drawn with ::before or ::after. So are dividers and underlines, which are not content.
    const hasPseudo = (element, framed) => ['::before', '::after'].some((pseudo) => {
        const style = getComputedStyle(element, pseudo);

        if (['none', 'normal'].includes(style.content) || style.display === 'none' || isInvisible(style)) {
            return false;
        }

        if (lengthOf(style, 'width', ['Left', 'Right']) <= 1 || lengthOf(style, 'height', ['Top', 'Bottom']) <= 1) {
            return false;
        }

        return !/^"\s*"$/.test(style.content)
            || !isTransparent(style.backgroundColor)
            || style.backgroundImage !== 'none'
            || (framed && hasFrame(element, style));
    });

    const hasSurface = (element, style) => !isTransparent(style.backgroundColor) || hasFrame(element, style);

    const paints = (element, overlay) => {
        const style = getComputedStyle(element);
        // The color and lines of a table cell, and those of a box around an empty link, are not content.
        const framed = !element.matches('td, th') && !(overlay && element.contains(overlay));

        if (isInvisible(style)) {
            return false;
        }

        // Such an element has no box of its own, only its text or shadow root shows.
        if (style.display === 'contents') {
            const range = document.createRange();
            range.selectNodeContents(element);

            return element.shadowRoot !== null || (hasText(element) && hasSize(range.getBoundingClientRect()));
        }

        return hasSize(element.getBoundingClientRect()) && (
            element.matches(MEDIA)
            || element.shadowRoot !== null
            || style.backgroundImage !== 'none'
            || hasText(element)
            // Such a frame on the picked element itself may be all it shows, such as the arrow of a dropdown.
            || hasPseudo(element, framed || (element === overlay && !element.matches('td, th')))
            || (framed && hasSurface(element, style))
        );
    };

    // Nothing inside such an element shows, whatever its own size: it is see-through, or it cuts off all of its content.
    const hidesContent = (element) => {
        const style = getComputedStyle(element);
        const { width, height } = element.getBoundingClientRect();

        return parseFloat(style.opacity) === 0
            || (style.display !== 'contents' && ((width <= 1 && style.overflowX !== 'visible') || (height <= 1 && style.overflowY !== 'visible')));
    };

    const hasContent = (element, overlay, accepts = () => true) => !hidesContent(element) && (
        (paints(element, overlay) && accepts(element))
        || Array.from(element.children).some((child) => hasContent(child, overlay, accepts))
    );

    const boxesOf = (element) => {
        const texts = textsOf(element).map((text) => {
            const range = document.createRange();
            range.selectNodeContents(text);

            return range.getBoundingClientRect();
        });

        return texts.length > 0 ? texts : [element.getBoundingClientRect()];
    };

    const overlaps = (element, box) => boxesOf(element).some((other) => hasSize({
        width: Math.min(box.right, other.right) - Math.max(box.left, other.left),
        height: Math.min(box.bottom, other.bottom) - Math.max(box.top, other.top),
    }));

    // A shape inside an SVG cannot be drawn on its own, so the whole SVG stands in for it. HTML inside an SVG can.
    const drawable = (element) => (element instanceof SVGElement && element.closest('svg')) || element;

    // An absolute element is laid out in its containing block, which may be further up than its parent. A fixed element
    // is laid out in the window, so its parent says nothing about what is under it.
    const containerOf = (element) => {
        const { position } = getComputedStyle(element);

        return position === 'fixed' ? null : drawable((position === 'absolute' && element.offsetParent) || element.parentElement);
    };

    // An element with display: contents has no box to capture, so its parent stands in for it.
    const boxed = (element) => {
        let node = element;

        while (getComputedStyle(node).display === 'contents' && node.parentElement !== null) {
            node = node.parentElement;
        }

        return node;
    };

    // A row or card is often made clickable with an empty link on top of it. The picked element is then that link, while
    // the user means what is under it: the nearest container that has content.
    // The link may have a tint or border of its own, often only while the pointer is on it. It is then still an overlay if
    // there is content right under it. Without that it is a shape in its own right, such as a color swatch.
    // A container larger than the window, such as the whole page, would become unreadable and is not used. Neither is one
    // with so many elements that the screenshot takes seconds, such as a long list, or one that is scrolled: the
    // screenshot always starts at the top, so it would show other rows than the user sees.
    const subjectOf = (picked) => {
        const target = boxed(drawable(picked));
        const style = getComputedStyle(target);
        const surfaced = !target.matches('td, th') && !isInvisible(style) && hasSurface(target, style);

        if (hasContent(target, target) || (surfaced && alphaOf(style.backgroundColor) * parseFloat(style.opacity) === 1)) {
            return target;
        }

        const area = ({ width, height }) => width * height;
        const targetBox = target.getBoundingClientRect();
        const limit = Math.max(window.innerWidth * window.innerHeight, area(targetBox) * 1.1);
        // The background of a container is under everything in it. It only counts if the picked element covers most of it.
        const isBackdrop = (element) => element.contains(target) && !hasText(element) && area(targetBox) < area(element.getBoundingClientRect()) / 2;
        const accepts = (element) => !surfaced || (!isBackdrop(element) && overlaps(element, targetBox));
        const isScrolled = (element) => element.scrollTop !== 0 || element.scrollLeft !== 0;

        for (let node = containerOf(target); node !== null && node !== document.body; node = containerOf(node)) {
            const box = node.getBoundingClientRect();

            if (area(box) > limit || isScrolled(node) || node.querySelectorAll('*').length > MAX_CONTAINER_ELEMENTS) {
                break;
            }

            if (hasSize(box) && hasContent(node, target, accepts)) {
                return node;
            }
        }

        return target;
    };

    const isDark = (color) => {
        const [red, green, blue] = (color.match(/[\d.]+/g) ?? [255, 255, 255]).map(Number);

        return 0.299 * red + 0.587 * green + 0.114 * blue < 128;
    };

    const capture = async (target) => {
        const { width, height } = target.getBoundingClientRect();
        const serialize = XMLSerializer.prototype.serializeToString;

        XMLSerializer.prototype.serializeToString = function (node) {
            if (node instanceof Element && !node.isConnected) {
                stripNonXmlAttributes(node);
            }

            return serialize.call(this, node);
        };

        try {
            return await window.htmlToImage.toJpeg(target, {
                backgroundColor: backgroundOf(target),
                filter: (node) => !(node instanceof Element && node.hasAttribute(MARKER)),
                height: Math.ceil(height),
                onImageErrorHandler: () => {},
                pixelRatio: 1,
                quality: SCREENSHOT_QUALITY,
                style: { margin: '0' },
                width: Math.ceil(width),
            });
        } catch {
            return '';
        } finally {
            XMLSerializer.prototype.serializeToString = serialize;
        }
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
        choose(target);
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
        show(hint, true);
        listen(true);
    };

    const stopPicking = () => {
        listen(false);
        show(hint, false);
        show(highlight, false);
    };

    const choose = async (target) => {
        stopPicking();
        selector = describe(target);
        screenshot = await capture(subjectOf(target));
        preview.src = screenshot;
        message.value = '';
        error.textContent = '';
        showSent(false);
        dialog.classList.toggle('aom-fb-dialog-dark', isDark(backgroundOf(document.body)));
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
