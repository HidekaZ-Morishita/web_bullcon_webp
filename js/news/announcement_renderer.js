// announcement_renderer.js
// お知らせ詳細ページのブロック描画モジュール

function escapeHtml(str) {
    if (str == null) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/**
 * テキスト内のURLをリンク化し、改行を <br> に変換
 */
function formatTextWithLinks(str) {
    if (!str) return '';
    const escaped = escapeHtml(str);
    const linked = escaped.replace(/(https?:\/\/[a-zA-Z0-9\-._~:/?#\[\]@!$&'()*+,;=%]+)/g, (match) => {
        let url = match;
        let trailing = '';
        while (url.length > 0 && /[.,;:!?')\]"]/.test(url.slice(-1))) {
            trailing = url.slice(-1) + trailing;
            url = url.slice(0, -1);
        }
        return `<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>${trailing}`;
    });
    return linked.replace(/\r?\n/g, '<br>');
}

/**
 * お知らせ本文ブロック1件をDOM要素に変換
 */
export function renderAnnouncementBlock(block) {
    if (!block || !block.type) return null;

    switch (block.type) {
        case 'paragraph': {
            const p = document.createElement('p');
            if (block.align) p.style.textAlign = block.align;
            if (block.bold) p.style.fontWeight = 'bold';
            if (block.color === 'red') {
                p.classList.add('text-color-red');
            } else if (block.color) {
                p.style.color = block.color;
            }
            p.innerHTML = formatTextWithLinks(block.content || '');
            return p;
        }

        case 'heading': {
            const p = document.createElement('p');
            p.classList.add('announcement-subheading');
            if (block.align) p.style.textAlign = block.align;
            const b = document.createElement('b');
            b.innerHTML = formatTextWithLinks(block.content || '');
            p.appendChild(b);
            return p;
        }

        case 'list': {
            const frag = document.createDocumentFragment();
            if (block.title && block.title.trim()) {
                const titleP = document.createElement('p');
                titleP.classList.add('announcement-list-title');
                titleP.innerHTML = `<b>${escapeHtml(block.title)}</b>`;
                frag.appendChild(titleP);
            }
            const ul = document.createElement('ul');
            ul.classList.add('announcement-bullet-list');
            (block.items || []).forEach(it => {
                const li = document.createElement('li');
                if (typeof it === 'string') {
                    li.innerHTML = formatTextWithLinks(it);
                } else if (it && typeof it === 'object') {
                    const label = (it.label || '').trim();
                    const text = formatTextWithLinks(it.text || '');
                    if (it.bold) li.style.fontWeight = 'bold';
                    if (it.color === 'red') li.classList.add('text-color-red');
                    else if (it.color) li.style.color = it.color;

                    if (label) {
                        li.innerHTML = `<strong>${escapeHtml(label)}：</strong>${text}`;
                    } else {
                        li.innerHTML = text;
                    }
                }
                ul.appendChild(li);
            });
            frag.appendChild(ul);
            return frag;
        }

        case 'divider': {
            const div = document.createElement('div');
            div.className = 'border-bottom';
            return div;
        }

        case 'image': {
            const div = document.createElement('div');
            div.className = 'attached-img';
            const img = document.createElement('img');
            img.src = block.url || '';
            img.alt = block.alt || '';
            img.loading = 'lazy';
            div.appendChild(img);
            if (block.caption && block.caption.trim()) {
                const cap = document.createElement('p');
                cap.className = 'attached-img-caption';
                cap.textContent = block.caption;
                div.appendChild(cap);
            }
            return div;
        }

        case 'link': {
            const p = document.createElement('p');
            if (block.align) p.style.textAlign = block.align;
            const prefix = block.prefix ? escapeHtml(block.prefix) : '';
            const suffix = block.suffix ? escapeHtml(block.suffix) : '';
            const label = escapeHtml(block.label || block.url || 'こちら');
            const url = (block.url || '').trim();
            const anchor = url
                ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" class="announcement-inline-link"><b>${label}</b></a>`
                : `<b>${label}</b>`;
            p.innerHTML = `${prefix}${anchor}${suffix}`;
            return p;
        }

        case 'html': {
            const div = document.createElement('div');
            div.className = 'announcement-html-block';
            div.innerHTML = block.content || '';
            return div;
        }

        default:
            return null;
    }
}

document.addEventListener('DOMContentLoaded', async () => {
    const articleEl = document.getElementById('announcement-article');
    const dateEl    = document.getElementById('announcement-date');
    const titleEl   = document.getElementById('announcement-title');
    const bodyEl    = document.getElementById('announcement-body');

    if (!articleEl || !dateEl || !titleEl || !bodyEl) return;

    const params = new URLSearchParams(window.location.search);
    const id = params.get('id');

    if (!id) {
        titleEl.textContent = 'お知らせが見つかりませんでした';
        bodyEl.innerHTML = '<p>URLに記事IDが指定されていません。<a href="./announcements.html">お知らせ一覧</a>からご覧ください。</p>';
        return;
    }

    try {
        const res = await fetch(`../../api/web_page/get_announcements.php?action=detail&id=${encodeURIComponent(id)}`, {
            cache: 'no-store',
            headers: { 'X-Requested-With': 'XMLHttpRequest' }
        });
        const data = await res.json();
        if (!res.ok || !data.success || !data.item) {
            throw new Error(data.error || '記事が見つかりませんでした');
        }

        const item = data.item;
        document.title = `${item.title} | Bullcon - フジ電機工業株式会社`;
        dateEl.textContent = `公開日：${item.date}`;
        titleEl.textContent = item.title;

        bodyEl.innerHTML = '';
        (item.body || []).forEach(block => {
            const el = renderAnnouncementBlock(block);
            if (el) bodyEl.appendChild(el);
        });
    } catch (err) {
        console.error('お知らせ詳細の読み込みエラー:', err);
        titleEl.textContent = 'お知らせを表示できませんでした';
        bodyEl.innerHTML = `<p>${escapeHtml(err.message)}</p><p><a href="./announcements.html">お知らせ一覧へ戻る</a></p>`;
    }
});
