/**
 * Synchronizes file path data attributes on a DOM element for compatibility
 * with style plugins like Page Color Prop and Supercharged Links.
 */
export function updateElementPathDatasets(
    el: HTMLElement,
    filePath: string | null | undefined,
): void {
    if (!filePath) {
        delete el.dataset.linkPath;
        delete el.dataset.path;
        delete el.dataset.href;
        delete el.dataset.linkDataHref;
        el.classList.remove('data-link-text');
        return;
    }

    el.dataset.linkPath = filePath;
    el.dataset.path = filePath;
    el.dataset.href = filePath;

    const hrefNoExt = filePath.replace(/\.md$/, '');
    el.dataset.linkDataHref = hrefNoExt;

    el.classList.add('data-link-text');
}

/**
 * Appends a file-explorer style extension tag (e.g. "HTML") after a file
 * title, for every file type except Markdown, as Obsidian's navigator does.
 */
export function appendFileExtensionTag(
    parent: HTMLElement,
    filePath: string | null | undefined,
): void {
    const name = filePath?.slice(filePath.lastIndexOf('/') + 1) ?? '';
    const dot = name.lastIndexOf('.');
    const extension = dot > 0 ? name.slice(dot + 1) : '';
    if (!extension || extension.toLowerCase() === 'md') return;
    const tag = parent.ownerDocument.createElement('span');
    tag.className = 'ntg-file-ext';
    tag.textContent = extension.toUpperCase();
    parent.appendChild(tag);
}
