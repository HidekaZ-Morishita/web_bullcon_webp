const MANUFACTURERS = [
    { key: 'toyota', label: 'トヨタ' },
    { key: 'lexus', label: 'レクサス' },
    { key: 'nissan', label: 'ニッサン' },
    { key: 'honda', label: 'ホンダ' },
    { key: 'mitsubishi', label: 'ミツビシ' },
    { key: 'subaru', label: 'スバル' },
    { key: 'suzuki', label: 'スズキ' },
    { key: 'daihatsu', label: 'ダイハツ' },
    { key: 'mazda', label: 'マツダ' },
    { key: 'isuzu', label: 'イスズ' },
    { key: 'hino', label: 'ヒノ' }
];

const pdfListContainer = document.getElementById('pdf-list-container');
const loadingMessage = document.getElementById('loading-message');
const pdfDateCache = new Map();

function getPdfLastModified(url) {
    if (pdfDateCache.has(url)) {
        return pdfDateCache.get(url);
    }
    const promise = fetch(url, { method: 'HEAD' })
        .then(response => {
            if (response.ok) {
                const lastModified = response.headers.get('Last-Modified');
                if (lastModified) {
                    const date = new Date(lastModified);
                    const year = date.getFullYear();
                    const month = String(date.getMonth() + 1).padStart(2, '0');
                    const day = String(date.getDate()).padStart(2, '0');
                    return `${year}.${month}.${day}`;
                }
            }
            return '';
        })
        .catch(() => '');
    pdfDateCache.set(url, promise);
    return promise;
}

function loadDatesForDetails(detailsElement) {
    if (detailsElement.dataset.datesLoaded === '1') return;
    detailsElement.dataset.datesLoaded = '1';

    const dateNodes = detailsElement.querySelectorAll('[data-pdf-date-url]');
    dateNodes.forEach(node => {
        const url = node.getAttribute('data-pdf-date-url');
        if (!url) return;
        getPdfLastModified(url).then(date => {
            if (date) {
                node.textContent = `${date} 更新`;
                node.classList.remove('is-empty');
            } else {
                node.textContent = '';
                node.classList.add('is-empty');
            }
        });
    });
}

function groupDataByCategory(data) {
    const groupedData = new Map();
    let currentCategory = null;
    for (const item of data) {
        if (item.type === 'category') {
            currentCategory = item.categoryName;
            if (!groupedData.has(currentCategory)) {
                groupedData.set(currentCategory, []);
            }
        } else if (currentCategory) {
            groupedData.get(currentCategory).push(item);
        }
    }
    return groupedData;
}

function buildMobileMakerFilter(onSelectMaker) {
    const wrap = document.createElement('div');
    wrap.className = 'mobile-maker-filter';

    const label = document.createElement('div');
    label.className = 'mobile-maker-filter-label';
    label.textContent = 'メーカーで絞り込む';
    wrap.appendChild(label);

    const list = document.createElement('div');
    list.className = 'mobile-maker-chip-list';

    const items = [{ key: 'all', label: 'すべて' }, ...MANUFACTURERS];
    items.forEach((m, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = idx === 0 ? 'mobile-maker-chip is-active' : 'mobile-maker-chip';
        btn.dataset.maker = m.key;
        btn.textContent = m.label;
        btn.addEventListener('click', () => {
            list.querySelectorAll('.mobile-maker-chip').forEach(b => b.classList.remove('is-active'));
            btn.classList.add('is-active');
            onSelectMaker(m.key);
        });
        list.appendChild(btn);
    });

    wrap.appendChild(list);
    return wrap;
}

function applyMobileMakerFilter(selectedMaker) {
    pdfListContainer.classList.toggle('is-maker-filtered', selectedMaker !== 'all');
    const allDetails = pdfListContainer.querySelectorAll('.category-details');
    allDetails.forEach(details => {
        const cards = details.querySelectorAll('.mobile-pdf-card');
        let visibleCardCount = 0;

        cards.forEach(card => {
            const rows = card.querySelectorAll('.mobile-pdf-row');
            let visibleRowCount = 0;

            rows.forEach(row => {
                if (row.dataset.alwaysShow === '1') {
                    row.classList.remove('is-filtered-out');
                    visibleRowCount++;
                    return;
                }
                const btns = row.querySelectorAll('.mobile-pdf-btn');
                let visibleBtnCount = 0;
                btns.forEach(btn => {
                    const match = selectedMaker === 'all' || btn.dataset.maker === selectedMaker;
                    btn.classList.toggle('is-filtered-out', !match);
                    if (match) visibleBtnCount++;
                });
                row.classList.toggle('is-filtered-out', visibleBtnCount === 0);
                if (visibleBtnCount > 0) visibleRowCount++;
            });

            card.classList.toggle('is-filtered-out', visibleRowCount === 0);
            if (visibleRowCount > 0) visibleCardCount++;
        });

        details.classList.toggle('is-mobile-hidden', visibleCardCount === 0);
    });
}

function buildMobileCards(products) {
    const cardsContainer = document.createElement('div');
    cardsContainer.className = 'mobile-pdf-cards';

    for (const product of products) {
        const card = document.createElement('div');
        card.className = 'mobile-pdf-card';

        const header = document.createElement('div');
        header.className = 'mobile-pdf-card-header';
        const prodLink = document.createElement('a');
        prodLink.href = product.productLink;
        prodLink.className = 'mobile-pdf-product-link';
        prodLink.innerHTML = `<span class="mobile-pdf-product-name"></span><span class="mobile-pdf-product-more">製品詳細 ›</span>`;
        prodLink.querySelector('.mobile-pdf-product-name').textContent = product.productName;
        header.appendChild(prodLink);
        card.appendChild(header);

        product.rows.forEach(rowData => {
            const rowDiv = document.createElement('div');
            rowDiv.className = 'mobile-pdf-row';

            const hasMeta = (rowData.category && rowData.category.trim()) || (rowData.category2 && rowData.category2.trim());
            if (hasMeta) {
                const metaDiv = document.createElement('div');
                metaDiv.className = 'mobile-pdf-row-meta';
                if (rowData.category && rowData.category.trim()) {
                    const catBadge = document.createElement('span');
                    catBadge.className = 'mobile-pdf-cat-badge';
                    catBadge.textContent = rowData.category;
                    metaDiv.appendChild(catBadge);
                }
                if (rowData.category2 && rowData.category2.trim()) {
                    const subSpan = document.createElement('span');
                    subSpan.className = 'mobile-pdf-subcat';
                    subSpan.innerHTML = rowData.category2;
                    metaDiv.appendChild(subSpan);
                }
                rowDiv.appendChild(metaDiv);
            }

            if (rowData.links && rowData.links.note) {
                rowDiv.dataset.alwaysShow = '1';
                const noteLink = document.createElement('a');
                noteLink.className = 'mobile-pdf-note-link';
                noteLink.href = rowData.links.link || '#';
                noteLink.target = '_blank';
                noteLink.rel = 'noopener noreferrer';
                noteLink.textContent = rowData.links.note;
                rowDiv.appendChild(noteLink);
            } else if (rowData.links) {
                const grid = document.createElement('div');
                grid.className = 'mobile-pdf-btn-grid';

                for (const m of MANUFACTURERS) {
                    const linkData = rowData.links[m.key];
                    if (!linkData || linkData.pdf === '-') continue;

                    if (linkData.pdf === '動作未確認') {
                        const div = document.createElement('div');
                        div.className = 'mobile-pdf-btn is-unconfirmed';
                        div.dataset.maker = m.key;
                        div.innerHTML = `<span class="mobile-pdf-maker">${m.label}</span><span class="mobile-pdf-date">動作未確認</span>`;
                        grid.appendChild(div);
                    } else {
                        const a = document.createElement('a');
                        a.className = 'mobile-pdf-btn';
                        a.href = linkData.pdf;
                        a.target = '_blank';
                        a.rel = 'noopener noreferrer';
                        a.dataset.maker = m.key;

                        const top = document.createElement('div');
                        top.className = 'mobile-pdf-btn-top';
                        const icon = document.createElement('img');
                        icon.src = '../../images/common/pdf_icon.webp';
                        icon.alt = 'PDF';
                        icon.className = 'mobile-pdf-btn-icon';
                        const makerSpan = document.createElement('span');
                        makerSpan.className = 'mobile-pdf-maker';
                        makerSpan.textContent = m.label;
                        const pdfBadgeSpan = document.createElement('span');
                        pdfBadgeSpan.className = 'mobile-pdf-action-label';
                        pdfBadgeSpan.textContent = 'PDF';
                        top.appendChild(icon);
                        top.appendChild(makerSpan);
                        top.appendChild(pdfBadgeSpan);

                        const dateSpan = document.createElement('span');
                        dateSpan.className = 'mobile-pdf-date is-empty';
                        dateSpan.textContent = '';
                        dateSpan.setAttribute('data-pdf-date-url', linkData.pdf);

                        a.appendChild(top);
                        a.appendChild(dateSpan);
                        grid.appendChild(a);
                    }
                }

                if (grid.children.length > 0) {
                    rowDiv.appendChild(grid);
                }
            }

            if (rowDiv.children.length > 0) {
                card.appendChild(rowDiv);
            }
        });

        cardsContainer.appendChild(card);
    }

    return cardsContainer;
}

async function renderCategoryTables(data) {
    if (!pdfListContainer) return;
    if (loadingMessage) {
        loadingMessage.remove();
    }
    const groupedData = groupDataByCategory(data);
    pdfListContainer.innerHTML = '';

    // モバイル用メーカー絞り込みバー
    const filterBar = buildMobileMakerFilter(applyMobileMakerFilter);
    pdfListContainer.appendChild(filterBar);

    for (const [categoryName, products] of groupedData.entries()) {
        if (products.length === 0) continue;

        const details = document.createElement('details');
        details.classList.add('category-details');

        const summary = document.createElement('summary');
        summary.classList.add('category-summary');
        summary.innerHTML = categoryName;
        details.appendChild(summary);

        // PC用テーブル
        const tableWrapper = document.createElement('div');
        tableWrapper.classList.add('table-wrapper');

        const topScroller = document.createElement('div');
        topScroller.id = `top-scroller-${categoryName.replace(/[^a-zA-Z0-9]/g, '')}`;
        topScroller.classList.add('top-scroller');
        topScroller.innerHTML = '<div></div>';

        details.addEventListener('toggle', () => {
            if (details.open) {
                loadDatesForDetails(details);
                setTimeout(() => {
                    syncTableWidths(details);
                    setupScrollSynchronization(details);
                }, 0);
            }
        });

        details.appendChild(topScroller);

        const table = document.createElement('table');
        const thead = document.createElement('thead');
        thead.innerHTML = `
<tr>
<th>製品名</th>
<th>区分</th>
<th>補足</th>
${MANUFACTURERS.map(m => `<th>${m.label}</th>`).join('\n')}
</tr>
`;
        table.appendChild(thead);

        const tbody = document.createElement('tbody');
        for (const product of products) {
            product.rows.forEach((rowData, rowIndex) => {
                const tr = document.createElement('tr');
                const tdProduct = document.createElement('td');
                tdProduct.classList.add('first-column');
                if (rowIndex === 0) {
                    const a = document.createElement('a');
                    a.href = product.productLink;
                    a.textContent = product.productName;
                    tdProduct.appendChild(a);
                    tdProduct.classList.add('product-name-cell');
                } else {
                    tdProduct.textContent = '同上';
                    tdProduct.classList.add('ditto-cell');
                }
                tr.appendChild(tdProduct);

                const tdCategory = document.createElement('td');
                tdCategory.textContent = rowData.category;
                tr.appendChild(tdCategory);

                const tdCategory2 = document.createElement('td');
                tdCategory2.innerHTML = rowData.category2;
                tr.appendChild(tdCategory2);

                if (rowData.links.note) {
                    const tdNote = document.createElement('td');
                    tdNote.setAttribute('colspan', 11);
                    tdNote.classList.add('bg-yellow');
                    const a = document.createElement('a');
                    a.href = rowData.links.link;
                    a.textContent = rowData.links.note;
                    tdNote.appendChild(a);
                    tr.appendChild(tdNote);
                } else {
                    for (const m of MANUFACTURERS) {
                        const linkData = rowData.links[m.key];
                        const tdLink = document.createElement('td');
                        if (!linkData || linkData.pdf === '-') {
                            tdLink.textContent = '-';
                        } else if (linkData.pdf === '動作未確認') {
                            tdLink.textContent = '動作未確認';
                        } else {
                            const a = document.createElement('a');
                            a.href = linkData.pdf;
                            a.target = '_blank';
                            a.rel = 'noopener noreferrer';
                            const img = document.createElement('img');
                            img.src = '../../images/common/pdf_icon.webp';
                            img.alt = 'PDFアイコン';
                            img.classList.add('pdf-icon');
                            a.appendChild(img);

                            const dateElement = document.createElement('div');
                            dateElement.textContent = '日付取得中...';
                            dateElement.style.fontSize = '0.85em';
                            dateElement.style.marginTop = '5px';
                            dateElement.classList.add('date-text');
                            dateElement.setAttribute('data-pdf-date-url', linkData.pdf);

                            tdLink.appendChild(a);
                            tdLink.appendChild(dateElement);
                        }
                        tr.appendChild(tdLink);
                    }
                }
                tbody.appendChild(tr);
            });
        }

        table.appendChild(tbody);
        tableWrapper.appendChild(table);
        details.appendChild(tableWrapper);

        // モバイル用カードUI
        const mobileCards = buildMobileCards(products);
        details.appendChild(mobileCards);

        pdfListContainer.appendChild(details);
    }
}

function syncTableWidths(detailsElement) {
    const tableWrapper = detailsElement.querySelector('.table-wrapper');
    const table = detailsElement.querySelector('table');
    if (!tableWrapper || tableWrapper.offsetParent === null) return;
    const headerCells = table ? table.querySelectorAll('thead th') : [];
    const bodyRows = table ? table.querySelectorAll('tbody tr') : [];
    const topScrollerInner = detailsElement.querySelector('.top-scroller > div');
    if (!table || bodyRows.length === 0 || !topScrollerInner) {
        return;
    }
    let firstDataRowCells = null;
    for (const row of bodyRows) {
        const cells = row.querySelectorAll('td');
        if (cells.length === headerCells.length) {
            firstDataRowCells = cells;
            break;
        }
    }
    if (firstDataRowCells) {
        headerCells.forEach((headerCell, index) => {
            if (firstDataRowCells[index]) {
                const cellWidth = firstDataRowCells[index].offsetWidth;
                headerCell.style.width = `${cellWidth}px`;
                headerCell.style.minWidth = `${cellWidth}px`;
                headerCell.style.boxSizing = 'border-box';
            }
        });
    }
    const scrollWidth = table.scrollWidth;
    topScrollerInner.style.width = `${scrollWidth}px`;
}

function setupScrollSynchronization(detailsElement) {
    const topScroller = detailsElement.querySelector('.top-scroller');
    const tableWrapper = detailsElement.querySelector('.table-wrapper');
    if (!topScroller || !tableWrapper || topScroller.dataset.syncBound === '1') return;
    topScroller.dataset.syncBound = '1';
    let isSyncing = false;
    topScroller.addEventListener('scroll', () => {
        if (!isSyncing) {
            isSyncing = true;
            tableWrapper.scrollLeft = topScroller.scrollLeft;
            setTimeout(() => { isSyncing = false; }, 0);
        }
    }, { passive: true });
    tableWrapper.addEventListener('scroll', () => {
        if (!isSyncing) {
            isSyncing = true;
            topScroller.scrollLeft = tableWrapper.scrollLeft;
            setTimeout(() => { isSyncing = false; }, 0);
        }
    }, { passive: true });
}

document.addEventListener('DOMContentLoaded', () => {
    fetch('./match_pdf.json')
        .then(response => {
            if (!response.ok) {
                throw new Error(`match_pdf.json の読み込みに失敗しました (${response.status})`);
            }
            return response.json();
        })
        .then(data => {
            renderCategoryTables(data);
        })
        .catch(error => {
            console.error('There was a problem with the fetch operation:', error);
            if (pdfListContainer) {
                pdfListContainer.innerHTML = '<p style="color: red; text-align: left;">適合データの読み込みに失敗しました。ファイルパスまたはJSON形式を確認してください。</p>';
            }
        });

    window.addEventListener('resize', () => {
        document.querySelectorAll('.category-details[open]').forEach(details => {
            syncTableWidths(details);
        });
    });
});
