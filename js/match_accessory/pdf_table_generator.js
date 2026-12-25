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

const pdfDatePromiseCache = new Map();
const pdfDateValueCache = new Map();
let bulkDatesLoaded = false;

async function preloadAllPdfDates() {
    if (bulkDatesLoaded) return;
    try {
        const res = await fetch('../../api/web_page/get_pdf_dates.php', { cache: 'no-cache' });
        if (res.ok) {
            const json = await res.json();
            if (json && json.success && json.dates && typeof json.dates === 'object') {
                Object.entries(json.dates).forEach(([url, dateStr]) => {
                    pdfDateValueCache.set(url, String(dateStr || ''));
                });
                bulkDatesLoaded = true;
            }
        }
    } catch (e) {
        // API未対応環境では個別の HEAD 取得へフォールバック
    }
}

let groupedCategories = new Map();
let activeCategory = 'all';
let activeMaker = 'all';
let sectionObserver = null;

function getPdfLastModified(url) {
    if (pdfDatePromiseCache.has(url)) {
        return pdfDatePromiseCache.get(url);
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
                    const formatted = `${year}.${month}.${day}`;
                    pdfDateValueCache.set(url, formatted);
                    return formatted;
                }
            }
            pdfDateValueCache.set(url, '');
            return '';
        })
        .catch(() => {
            pdfDateValueCache.set(url, '');
            return '';
        });
    pdfDatePromiseCache.set(url, promise);
    return promise;
}

function hydrateDatesInSection(sectionEl) {
    if (!sectionEl || sectionEl.dataset.datesHydrated === '1') return;
    sectionEl.dataset.datesHydrated = '1';

    const nodes = sectionEl.querySelectorAll('[data-pdf-date-url]');
    nodes.forEach(node => {
        const url = node.getAttribute('data-pdf-date-url');
        if (!url) return;

        const applyDate = (dateStr) => {
            const mode = node.dataset.dateMode || 'pc';
            if (dateStr) {
                if (mode === 'mobile' || mode === 'single') {
                    node.textContent = `${dateStr} 更新`;
                } else {
                    node.textContent = dateStr;
                }
                node.classList.remove('is-empty');
                const anchor = node.closest('a');
                if (anchor && anchor.dataset.baseTitle) {
                    anchor.title = `${anchor.dataset.baseTitle}（${dateStr} 更新）`;
                }
            } else {
                node.textContent = mode === 'single' ? 'PDFを開く' : '';
                node.classList.toggle('is-empty', mode !== 'single');
            }
        };

        if (pdfDateValueCache.has(url)) {
            applyDate(pdfDateValueCache.get(url));
        } else {
            getPdfLastModified(url).then(applyDate);
        }
    });
}

function groupDataByCategory(data) {
    const grouped = new Map();
    let currentCategory = null;
    for (const item of data) {
        if (item.type === 'category') {
            currentCategory = item.categoryName;
            if (!grouped.has(currentCategory)) {
                grouped.set(currentCategory, []);
            }
        } else if (currentCategory) {
            grouped.get(currentCategory).push(item);
        }
    }
    return grouped;
}

function getShortTabLabel(categoryName) {
    return categoryName
        .replace(' シリーズ', '')
        .replace('シリーズ', '');
}

function hasMeaningfulSubcat(products) {
    return products.some(product =>
        product.rows.some(r => {
            const v = (r.category2 || '').trim();
            return v !== '' && v !== '-';
        })
    );
}

/**
 * 選択中のメーカー条件で、表示対象となる製品・行だけを抽出
 */
function filterProductsForMaker(products, makerKey) {
    if (makerKey === 'all') {
        return products;
    }
    const filtered = [];
    for (const product of products) {
        if (product.hideWhenMakerFiltered) continue;
        const matchedRows = product.rows.filter(row => {
            if (row.links && row.links.note) return true;
            const linkData = row.links ? row.links[makerKey] : null;
            return Boolean(linkData && linkData.pdf && linkData.pdf !== '-');
        });
        if (matchedRows.length > 0) {
            filtered.push({ ...product, rows: matchedRows });
        }
    }
    return filtered;
}

function buildControls(categoryNames) {
    const controls = document.createElement('div');
    controls.className = 'pdf-controls';

    // 1段目：カテゴリ切替タブ
    const tabsRow = document.createElement('div');
    tabsRow.className = 'pdf-category-tabs';
    tabsRow.setAttribute('role', 'tablist');
    tabsRow.setAttribute('aria-label', '製品カテゴリ切替');

    const tabItems = [
        { key: 'all', label: 'すべての製品' },
        ...categoryNames.map(name => ({ key: name, label: getShortTabLabel(name) }))
    ];

    tabItems.forEach(item => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `pdf-cat-tab ${activeCategory === item.key ? 'is-active' : ''}`;
        btn.dataset.category = item.key;
        btn.setAttribute('role', 'tab');
        btn.setAttribute('aria-selected', String(activeCategory === item.key));
        btn.textContent = item.label;
        btn.addEventListener('click', () => {
            if (activeCategory === item.key) return;
            activeCategory = item.key;
            tabsRow.querySelectorAll('.pdf-cat-tab').forEach(b => {
                const isAct = b.dataset.category === activeCategory;
                b.classList.toggle('is-active', isAct);
                b.setAttribute('aria-selected', String(isAct));
            });
            renderSections();
        });
        tabsRow.appendChild(btn);
    });
    controls.appendChild(tabsRow);

    // 2段目：メーカー絞り込みバー（PC・モバイル共通）
    const makerBar = document.createElement('div');
    makerBar.className = 'pdf-maker-bar';

    const makerLabel = document.createElement('span');
    makerLabel.className = 'pdf-maker-label';
    makerLabel.textContent = 'メーカー絞り込み：';
    makerBar.appendChild(makerLabel);

    const chipList = document.createElement('div');
    chipList.className = 'pdf-maker-chip-list';

    const makerItems = [{ key: 'all', label: '全メーカー' }, ...MANUFACTURERS];
    makerItems.forEach(m => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `pdf-maker-chip ${activeMaker === m.key ? 'is-active' : ''}`;
        btn.dataset.maker = m.key;
        btn.textContent = m.label;
        btn.addEventListener('click', () => {
            if (activeMaker === m.key) return;
            activeMaker = m.key;
            chipList.querySelectorAll('.pdf-maker-chip').forEach(b => {
                b.classList.toggle('is-active', b.dataset.maker === activeMaker);
            });
            renderSections();
        });
        chipList.appendChild(btn);
    });
    makerBar.appendChild(chipList);
    controls.appendChild(makerBar);

    // 絞り込み中ステータスバー（動的に更新）
    const statusBar = document.createElement('div');
    statusBar.id = 'pdf-filter-status';
    statusBar.className = 'pdf-filter-status';
    statusBar.style.display = 'none';
    controls.appendChild(statusBar);

    return controls;
}

function buildPcMatrixTable(products, makerKey) {
    const isSingleMaker = makerKey !== 'all';
    const targetMakers = isSingleMaker
        ? MANUFACTURERS.filter(m => m.key === makerKey)
        : MANUFACTURERS;
    const showSubcat = hasMeaningfulSubcat(products);

    const tableWrapper = document.createElement('div');
    tableWrapper.className = 'table-wrapper';

    const table = document.createElement('table');
    table.className = 'pdf-matrix-table';
    if (!showSubcat) table.classList.add('no-subcat');
    if (isSingleMaker) table.classList.add('is-single-maker');

    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');

    const thProd = document.createElement('th');
    thProd.className = 'col-product';
    thProd.textContent = '製品名';
    headRow.appendChild(thProd);

    const thCat = document.createElement('th');
    thCat.className = 'col-category';
    thCat.textContent = '区分';
    headRow.appendChild(thCat);

    if (showSubcat) {
        const thSub = document.createElement('th');
        thSub.className = 'col-subcat';
        thSub.textContent = '補足';
        headRow.appendChild(thSub);
    }

    targetMakers.forEach(m => {
        const th = document.createElement('th');
        th.className = `col-maker ${isSingleMaker ? 'is-focused' : ''}`;
        th.textContent = m.label;
        headRow.appendChild(th);
    });

    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');

    products.forEach(product => {
        const rowCount = product.rows.length;
        product.rows.forEach((rowData, rowIndex) => {
            const tr = document.createElement('tr');
            if (rowIndex === rowCount - 1) {
                tr.classList.add('is-product-end');
            }

            // 1列目：製品名（rowspan結合で「同上」を廃止・productSubがある場合は下段に表示）
            if (rowIndex === 0) {
                const tdProduct = document.createElement('td');
                tdProduct.className = 'col-product';
                if (rowCount > 1) {
                    tdProduct.setAttribute('rowspan', String(rowCount));
                }
                const a = document.createElement('a');
                a.href = product.productLink;
                a.className = 'pdf-product-link';
                a.textContent = product.productName;
                tdProduct.appendChild(a);
                if (product.productSub) {
                    const sub = document.createElement('span');
                    sub.className = 'pdf-product-sub';
                    sub.innerHTML = product.productSub;
                    tdProduct.appendChild(sub);
                }
                tr.appendChild(tdProduct);
            }

            // 2列目：区分
            const tdCat = document.createElement('td');
            tdCat.className = 'col-category';
            tdCat.textContent = rowData.category || '-';
            tr.appendChild(tdCat);

            // 3列目：補足（必要カテゴリのみ表示）
            if (showSubcat) {
                const tdSub = document.createElement('td');
                tdSub.className = 'col-subcat';
                tdSub.innerHTML = (rowData.category2 && rowData.category2 !== '-') ? rowData.category2 : '<span style="color:#cbd5e1;">-</span>';
                tr.appendChild(tdSub);
            }

            // メーカー列
            if (rowData.links && rowData.links.note) {
                const tdNote = document.createElement('td');
                tdNote.setAttribute('colspan', String(targetMakers.length));
                tdNote.className = 'cell-note';
                const a = document.createElement('a');
                a.href = rowData.links.link || product.productLink;
                a.className = 'pdf-note-link';
                a.textContent = rowData.links.note;
                tdNote.appendChild(a);
                tr.appendChild(tdNote);
            } else {
                targetMakers.forEach(m => {
                    const linkData = rowData.links ? rowData.links[m.key] : null;
                    const td = document.createElement('td');

                    if (!linkData || !linkData.pdf || linkData.pdf === '-') {
                        td.className = 'cell-none';
                        td.textContent = '-';
                    } else if (linkData.pdf === '動作未確認') {
                        td.className = 'cell-unconfirmed';
                        td.innerHTML = '<span class="pdf-unconfirmed-badge">動作未確認</span>';
                    } else {
                        td.className = `cell-pdf ${isSingleMaker ? 'is-focused' : ''}`;
                        const a = document.createElement('a');
                        a.href = linkData.pdf;
                        a.target = '_blank';
                        a.rel = 'noopener noreferrer';
                        a.className = 'pdf-cell-link';
                        const plainSub = product.productSub ? `（${product.productSub.replace(/<[^>]+>/g, '')}）` : '';
                        const baseTitle = `${product.productName}${plainSub} / ${m.label} 適合表PDF`;
                        a.dataset.baseTitle = baseTitle;
                        a.title = baseTitle;

                        const img = document.createElement('img');
                        img.src = '../../images/common/pdf_icon.webp';
                        img.alt = `${m.label} PDF`;
                        img.className = 'pdf-icon';

                        const dateEl = document.createElement('span');
                        dateEl.className = 'pdf-date-text is-empty';
                        const dateMode = isSingleMaker ? 'single' : 'pc';
                        dateEl.dataset.dateMode = dateMode;
                        dateEl.setAttribute('data-pdf-date-url', linkData.pdf);
                        if (pdfDateValueCache.has(linkData.pdf)) {
                            const cached = pdfDateValueCache.get(linkData.pdf);
                            if (cached) {
                                dateEl.textContent = isSingleMaker ? `${cached} 更新` : cached;
                                dateEl.classList.remove('is-empty');
                                a.title = `${baseTitle}（${cached} 更新）`;
                            } else if (isSingleMaker) {
                                dateEl.textContent = 'PDFを開く';
                                dateEl.classList.remove('is-empty');
                            }
                        } else if (isSingleMaker) {
                            dateEl.textContent = 'PDFを開く';
                            dateEl.classList.remove('is-empty');
                        }

                        a.appendChild(img);
                        a.appendChild(dateEl);
                        td.appendChild(a);
                    }
                    tr.appendChild(td);
                });
            }

            tbody.appendChild(tr);
        });
    });

    table.appendChild(tbody);
    tableWrapper.appendChild(table);
    return tableWrapper;
}

function buildMobileCards(products, makerKey) {
    const isSingleMaker = makerKey !== 'all';
    const targetMakers = isSingleMaker
        ? MANUFACTURERS.filter(m => m.key === makerKey)
        : MANUFACTURERS;

    const cardsContainer = document.createElement('div');
    cardsContainer.className = `mobile-pdf-cards ${isSingleMaker ? 'is-single-maker' : ''}`;

    products.forEach(product => {
        const card = document.createElement('div');
        card.className = 'mobile-pdf-card';

        const header = document.createElement('div');
        header.className = 'mobile-pdf-card-header';
        const prodLink = document.createElement('a');
        prodLink.href = product.productLink;
        prodLink.className = 'mobile-pdf-product-link';
        prodLink.innerHTML = `<span class="mobile-pdf-product-title-wrap"><span class="mobile-pdf-product-name"></span></span><span class="mobile-pdf-product-more">製品詳細 ›</span>`;
        prodLink.querySelector('.mobile-pdf-product-name').textContent = product.productName;
        if (product.productSub) {
            const subSpan = document.createElement('span');
            subSpan.className = 'mobile-pdf-product-sub';
            subSpan.innerHTML = product.productSub;
            prodLink.querySelector('.mobile-pdf-product-title-wrap').appendChild(subSpan);
        }
        header.appendChild(prodLink);
        card.appendChild(header);

        product.rows.forEach(rowData => {
            const rowDiv = document.createElement('div');
            rowDiv.className = 'mobile-pdf-row';

            const catText = (rowData.category || '').trim();
            const subText = (rowData.category2 || '').trim();
            if (catText || (subText && subText !== '-')) {
                const metaDiv = document.createElement('div');
                metaDiv.className = 'mobile-pdf-row-meta';
                if (catText) {
                    const catBadge = document.createElement('span');
                    catBadge.className = 'mobile-pdf-cat-badge';
                    catBadge.textContent = catText;
                    metaDiv.appendChild(catBadge);
                }
                if (subText && subText !== '-') {
                    const subSpan = document.createElement('span');
                    subSpan.className = 'mobile-pdf-subcat';
                    subSpan.innerHTML = subText;
                    metaDiv.appendChild(subSpan);
                }
                rowDiv.appendChild(metaDiv);
            }

            if (rowData.links && rowData.links.note) {
                rowDiv.classList.add('is-note-row');
                const noteLink = document.createElement('a');
                noteLink.className = 'mobile-pdf-note-link';
                noteLink.href = rowData.links.link || product.productLink;
                noteLink.target = '_blank';
                noteLink.rel = 'noopener noreferrer';
                noteLink.textContent = rowData.links.note;
                rowDiv.appendChild(noteLink);
            } else if (rowData.links) {
                const grid = document.createElement('div');
                grid.className = 'mobile-pdf-btn-grid';

                targetMakers.forEach(m => {
                    const linkData = rowData.links[m.key];
                    if (!linkData || !linkData.pdf || linkData.pdf === '-') return;

                    if (linkData.pdf === '動作未確認') {
                        const div = document.createElement('div');
                        div.className = 'mobile-pdf-btn is-unconfirmed';
                        div.innerHTML = `<span class="mobile-pdf-maker">${m.label}</span><span class="mobile-pdf-date">動作未確認</span>`;
                        grid.appendChild(div);
                    } else {
                        const a = document.createElement('a');
                        a.className = 'mobile-pdf-btn';
                        a.href = linkData.pdf;
                        a.target = '_blank';
                        a.rel = 'noopener noreferrer';

                        const top = document.createElement('div');
                        top.className = 'mobile-pdf-btn-top';
                        const icon = document.createElement('img');
                        icon.src = '../../images/common/pdf_icon.webp';
                        icon.alt = 'PDF';
                        icon.className = 'mobile-pdf-btn-icon';
                        const labelSpan = document.createElement('span');
                        labelSpan.className = 'mobile-pdf-maker';
                        labelSpan.textContent = isSingleMaker ? 'PDF' : m.label;
                        top.appendChild(icon);
                        top.appendChild(labelSpan);

                        const dateSpan = document.createElement('span');
                        dateSpan.className = 'mobile-pdf-date is-empty';
                        dateSpan.dataset.dateMode = 'mobile';
                        dateSpan.setAttribute('data-pdf-date-url', linkData.pdf);
                        if (pdfDateValueCache.has(linkData.pdf)) {
                            const cached = pdfDateValueCache.get(linkData.pdf);
                            if (cached) {
                                dateSpan.textContent = `${cached} 更新`;
                                dateSpan.classList.remove('is-empty');
                            }
                        }

                        a.appendChild(top);
                        a.appendChild(dateSpan);
                        grid.appendChild(a);
                    }
                });

                if (grid.children.length > 0) {
                    rowDiv.appendChild(grid);
                }
            }

            if (rowDiv.children.length > 0) {
                card.appendChild(rowDiv);
            }
        });

        cardsContainer.appendChild(card);
    });

    return cardsContainer;
}

function updateFilterStatusBar(totalVisibleProducts) {
    const statusBar = document.getElementById('pdf-filter-status');
    if (!statusBar) return;

    if (activeCategory === 'all' && activeMaker === 'all') {
        statusBar.style.display = 'none';
        statusBar.innerHTML = '';
        return;
    }

    const parts = [];
    if (activeCategory !== 'all') {
        parts.push(`カテゴリ：${getShortTabLabel(activeCategory)}`);
    }
    if (activeMaker !== 'all') {
        const m = MANUFACTURERS.find(item => item.key === activeMaker);
        parts.push(`メーカー：${m ? m.label : activeMaker}`);
    }

    statusBar.innerHTML = `
        <span><strong>${parts.join(' ／ ')}</strong> で絞り込み中（該当 ${totalVisibleProducts} 製品）</span>
        <button type="button" class="pdf-filter-reset-btn">絞り込み解除</button>
    `;
    statusBar.querySelector('.pdf-filter-reset-btn').addEventListener('click', () => {
        activeCategory = 'all';
        activeMaker = 'all';
        document.querySelectorAll('.pdf-cat-tab').forEach(b => {
            const isAct = b.dataset.category === 'all';
            b.classList.toggle('is-active', isAct);
            b.setAttribute('aria-selected', String(isAct));
        });
        document.querySelectorAll('.pdf-maker-chip').forEach(b => {
            b.classList.toggle('is-active', b.dataset.maker === 'all');
        });
        renderSections();
    });
    statusBar.style.display = 'flex';
}

function renderSections() {
    let sectionsWrap = document.getElementById('pdf-sections-wrap');
    if (!sectionsWrap) {
        sectionsWrap = document.createElement('div');
        sectionsWrap.id = 'pdf-sections-wrap';
        pdfListContainer.appendChild(sectionsWrap);
    }
    sectionsWrap.innerHTML = '';

    if (sectionObserver) {
        sectionObserver.disconnect();
    }
    if ('IntersectionObserver' in window) {
        sectionObserver = new IntersectionObserver((entries) => {
            entries.forEach(entry => {
                if (entry.isIntersecting) {
                    hydrateDatesInSection(entry.target);
                    sectionObserver.unobserve(entry.target);
                }
            });
        }, { rootMargin: '200px 0px' });
    }

    let totalVisibleProducts = 0;

    for (const [categoryName, products] of groupedCategories.entries()) {
        if (activeCategory !== 'all' && activeCategory !== categoryName) continue;
        const visibleProducts = filterProductsForMaker(products, activeMaker);
        if (visibleProducts.length === 0) continue;

        totalVisibleProducts += visibleProducts.length;

        const section = document.createElement('section');
        section.className = 'pdf-category-section';

        const heading = document.createElement('h3');
        heading.className = 'pdf-category-heading';
        heading.innerHTML = `<span></span><span class="pdf-category-count"></span>`;
        heading.querySelector('span').textContent = categoryName;
        heading.querySelector('.pdf-category-count').textContent = `${visibleProducts.length} 件`;
        section.appendChild(heading);

        section.appendChild(buildPcMatrixTable(visibleProducts, activeMaker));
        section.appendChild(buildMobileCards(visibleProducts, activeMaker));

        sectionsWrap.appendChild(section);

        if (sectionObserver) {
            sectionObserver.observe(section);
        } else {
            hydrateDatesInSection(section);
        }
    }

    if (totalVisibleProducts === 0) {
        const emptyDiv = document.createElement('div');
        emptyDiv.className = 'pdf-empty-message';
        emptyDiv.textContent = '選択された条件に該当する適合表PDFはありません。';
        sectionsWrap.appendChild(emptyDiv);
    }

    updateFilterStatusBar(totalVisibleProducts);
}

function initializePdfView(data) {
    if (!pdfListContainer) return;
    if (loadingMessage) loadingMessage.remove();

    groupedCategories = groupDataByCategory(data);
    const categoryNames = Array.from(groupedCategories.entries())
        .filter(([, products]) => products.length > 0)
        .map(([name]) => name);

    pdfListContainer.innerHTML = '';
    pdfListContainer.appendChild(buildControls(categoryNames));
    renderSections();
}

document.addEventListener('DOMContentLoaded', () => {
    Promise.all([
        fetch('./match_pdf.json?v=20261225_05').then(response => {
            if (!response.ok) {
                throw new Error(`match_pdf.json の読み込みに失敗しました (${response.status})`);
            }
            return response.json();
        }),
        preloadAllPdfDates()
    ])
        .then(([data]) => {
            initializePdfView(data);
        })
        .catch(error => {
            console.error('There was a problem with the fetch operation:', error);
            if (pdfListContainer) {
                pdfListContainer.innerHTML = '<p style="color: red; text-align: left;">適合データの読み込みに失敗しました。ファイルパスまたはJSON形式を確認してください。</p>';
            }
        });
});
