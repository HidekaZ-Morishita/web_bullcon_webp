import { getCompatibilityData } from './match_api_client.js';
import { initializeAndGetMapNotes, initializeAndGetCarModel, initializeAndGetMonitorNumber } from './match.js';
import { loadProductUrlMap, getProductUrl, getProductLinkInfo } from './product_url_loader.js';

const MATCH_API_URL = '../../api/web_page/get_products_compatibility.php';
const LATEST_MATCH_API_URL = '../../api/web_page/get_latest_compatibility.php';
const MAKER_HONDA = 'ホンダ';
let allSearchResultsCache = [];
let currentHeaderData = [];

const pdfExportState = window.__bullconPdfExportState || (window.__bullconPdfExportState = {
    mode: null,       // 'compact' | 'standard' | 'reverse'
    items: [],
    headerData: [],
    productKey: '',
    maker: ''
});

function setPdfExportState(next) {
    pdfExportState.mode = next.mode || null;
    pdfExportState.items = Array.isArray(next.items) ? next.items : [];
    pdfExportState.headerData = Array.isArray(next.headerData) ? next.headerData : [];
    pdfExportState.productKey = next.productKey || '';
    pdfExportState.maker = next.maker || '';
}

/**
 * PDF出力・プレビュー用に、表示中（絞り込み後）のレコードを
 * 従来のフル表示デザイン（価格・ナビ操作・自車位置・DVD視聴・備考をセル内展開）で構築する
 * @returns {HTMLTableElement|null}
 */
export function buildLegacyPdfTableElement() {
    if (pdfExportState.mode !== 'compact' || !pdfExportState.headerData.length || !pdfExportState.items.length) {
        return null;
    }

    const { items, headerData, productKey, maker } = pdfExportState;
    const savedData = getSavedItemsMap();

    const table = document.createElement('table');
    table.className = 'result-table pdf-legacy-export-table';

    const thead = document.createElement('thead');
    thead.style.position = 'static';

    const mainHeaderRow = document.createElement('tr');
    const emptyTh = document.createElement('th');
    emptyTh.textContent = '';
    mainHeaderRow.appendChild(emptyTh);

    headerData.forEach(header => {
        const th = document.createElement('th');
        th.textContent = header.label;
        th.setAttribute('colspan', header.subHeaders.length);
        mainHeaderRow.appendChild(th);
    });
    thead.appendChild(mainHeaderRow);

    const subHeaderRow = document.createElement('tr');
    const checkboxTh = document.createElement('th');
    checkboxTh.textContent = '保存';
    checkboxTh.width = '10px';
    subHeaderRow.appendChild(checkboxTh);

    headerData.forEach(header => {
        header.subHeaders.forEach(subHeader => {
            const th = document.createElement('th');
            th.textContent = resolveSubHeaderLabel(subHeader, maker);
            th.width = '80px';
            subHeaderRow.appendChild(th);
        });
    });
    thead.appendChild(subHeaderRow);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    const allColumns = headerData.flatMap(header => header.subHeaders);

    items.forEach(item => {
        const row = document.createElement('tr');

        const checkTd = document.createElement('td');
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.className = 'save-checkbox';
        const rowId = getRowUniqueId(item);
        checkbox.checked = !!(savedData[productKey] && savedData[productKey].items[rowId]);
        checkTd.appendChild(checkbox);
        row.appendChild(checkTd);

        allColumns.forEach(col => {
            const td = document.createElement('td');
            if (col.priceKeys) {
                td.innerHTML = createPriceCellHtml(item, col);
            } else if (col.key === 'notes') {
                td.innerHTML = createNotesCellHtml(item);
            } else {
                td.innerHTML = formatCellText(item[col.key] || '');
            }
            row.appendChild(td);
        });
        tbody.appendChild(row);
    });
    table.appendChild(tbody);

    return table;
}

export function getSavedItemsMap() {
    const saved = localStorage.getItem('compatibility_saved_data_map');
    try {
        return saved ? JSON.parse(saved) : {};
    } catch (e) {
        console.error("Error parsing saved items map from localStorage:", e);
        return {};
    }
}

export function setSavedItemsMap(map) {
    try {
        localStorage.setItem('compatibility_saved_data_map', JSON.stringify(map));
    } catch (e) {
        console.error("Error setting saved items map to localStorage:", e);
    }
}

export function getRowUniqueId(item) {
    const model = item.car_model || '';
    const date = item.print_date || '';
    const modelNum = item.model_number || '';
    const monitorNum = item.monitor_number || '';
    return `${model}|${date}|${modelNum}|${monitorNum}`;
}

function handleCheckboxChange(event) {
    const checkbox = event.target;
    const rowId = checkbox.dataset.rowId;
    const productName = checkbox.dataset.productName;

    if (!rowId || !productName) return;

    let savedData = getSavedItemsMap();

    if (checkbox.checked) {
        const itemToSave = allSearchResultsCache.find(item => getRowUniqueId(item) === rowId);
        if (itemToSave) {
            if (!savedData[productName]) {
                savedData[productName] = {
                    headerData: currentHeaderData,
                    items: {}
                };
            }
            savedData[productName].items[rowId] = itemToSave;
        }
    } else {
        if (savedData[productName] && savedData[productName].items[rowId]) {
            delete savedData[productName].items[rowId];
            if (Object.keys(savedData[productName].items).length === 0) {
                delete savedData[productName];
            }
        }
    }
    setSavedItemsMap(savedData);
}

function scrollToResultArea() {
    const resultEl = document.getElementById('result');
    if (!resultEl) return;
    requestAnimationFrame(() => {
        const headerHeight = document.querySelector('.header')?.offsetHeight || 80;
        const targetTop = resultEl.getBoundingClientRect().top + window.scrollY - headerHeight - 16;
        window.scrollTo({
            top: Math.max(0, targetTop),
            behavior: 'smooth'
        });
    });
}

export function clearLatestQuickFilter() {
    const existing = document.getElementById('latest-quick-filter-bar');
    if (existing) existing.remove();
    setPdfExportState({ mode: null, items: [], headerData: [], productKey: '', maker: '' });
}

function normalizeFilterText(str) {
    return String(str || '')
        .replace(/[！-～]/g, s => String.fromCharCode(s.charCodeAt(0) - 0xFEE0))
        .replace(/[\u3041-\u3096]/g, ch => String.fromCharCode(ch.charCodeAt(0) + 0x60))
        .replace(/　/g, ' ')
        .replace(/[ー‐‑‒–—―−-]/g, '')
        .toLowerCase();
}

function formatCellText(raw) {
    if (raw === null || raw === undefined) return '';
    return String(raw).replace(/\\r\\n|\\n|\r?\n/g, '<br>');
}

/**
 * DBの省略型式表記（XEAM11.15, MXPK11.13.16.18, AZSH36W,37W, RV3/4 等）を展開した検索用文字列を返す
 */
function expandModelNumbersForSearch(raw) {
    if (!raw) return '';
    const normalized = String(raw)
        .replace(/\\r\\n|\\n|\\r/g, ' ')
        .replace(/[！-～]/g, s => String.fromCharCode(s.charCodeAt(0) - 0xFEE0))
        .replace(/[\r\n\t（）()【】「」]+/g, ' ')
        .toUpperCase();
    const parts = normalized.split(/([.,\/・･、\s]+)/);
    const expanded = [];
    let currentPrefix = '';
    let lastCode = '';
    let lastDelim = '';

    for (const part of parts) {
        if (!part) continue;
        if (/^[.,\/・･、\s]+$/.test(part)) {
            lastDelim = part.trim();
            continue;
        }
        const tok = part.replace(/[^A-Z0-9\-#]/g, '');
        if (!tok) continue;

        if (/^[A-Z]/.test(tok)) {
            if (lastDelim === '/' && /^[A-Z]{1,2}$/.test(tok) && lastCode && /[0-9]/.test(lastCode)) {
                const m = lastCode.match(/^([A-Z0-9\-]+[0-9])[A-Z]*$/);
                if (m) {
                    const code = m[1] + tok;
                    expanded.push(code);
                    lastCode = code;
                    lastDelim = '';
                    continue;
                }
            }
            expanded.push(tok);
            lastCode = tok;
            const pm = tok.match(/^([A-Z]+)[0-9#]/);
            if (pm) currentPrefix = pm[1];
        } else if (/^[0-9]/.test(tok)) {
            const code = currentPrefix ? (currentPrefix + tok) : tok;
            expanded.push(code);
            lastCode = code;
        }
        lastDelim = '';
    }
    return expanded.join(' ');
}

function resolveSubHeaderLabel(subHeader, selectedMaker) {
    if (subHeader.label === 'nav_col_2') {
        return selectedMaker === MAKER_HONDA
            ? 'LEDスイッチ切替タイプ_2'
            : 'サービスホールスイッチ切替タイプ';
    }
    return subHeader.label;
}

function parseNoteNumbers(notesString) {
    if (!notesString) return [];
    return String(notesString)
        .replace(/[{}]/g, '')
        .split(',')
        .map(p => p.trim())
        .filter(Boolean);
}

function formatNoteBadgeLabel(numStr) {
    const num = parseInt(numStr, 10);
    if (!isNaN(num) && num >= 900 && num < 1000) {
        return `S${num - 900}`;
    }
    return numStr;
}

function buildCompactNotesHtml(item) {
    const nums = parseNoteNumbers(item['notes']);
    if (nums.length === 0) return '<span class="compact-empty">-</span>';
    return `<div class="compact-notes-wrap">${nums.map(n => `<span class="compact-note-chip">※${formatNoteBadgeLabel(n)}</span>`).join('')}</div>`;
}

function formatPriceText(raw) {
    if (!raw) return '';
    return String(raw).replace(/[\\￥¥]+/g, '￥');
}

function buildDetailPanelHtml(item, headerData, selectedMaker, noteSet) {
    const infoItems = [];
    const partCards = [];

    headerData.forEach(group => {
        group.subHeaders.forEach(col => {
            if (col.key === 'notes') return;
            if (col.priceKeys) {
                const rawVal = (item[col.key] || '').trim();
                if (!rawVal || rawVal === '-' || rawVal === '←') return;

                const typeLabel = resolveSubHeaderLabel(col, selectedMaker);
                const partHtml = renderPartNumberWithLinks(rawVal);
                const excl = col.priceKeys?.excl ? formatPriceText(item[col.priceKeys.excl]) : '';
                const incl = col.priceKeys?.incl ? formatPriceText(item[col.priceKeys.incl]) : '';

                const optDefs = [
                    ['nav', 'ナビ操作'],
                    ['vehicle_pos', '自車位置'],
                    ['excl_input', '外部入力'],
                    ['tv', 'デジタルTV'],
                    ['cd', 'CD再生'],
                    ['dvd', 'DVD視聴'],
                    ['rear', 'リアモニター']
                ];
                const optPills = [];
                if (col.option) {
                    optDefs.forEach(([optKey, optLabel]) => {
                        if (col.option[optKey]) {
                            const val = (item[col.option[optKey]] || '-').replace(/\\/g, '￥');
                            const isOk = val === '○' || val === '〇';
                            optPills.push(`<span class="latest-detail-opt-pill ${isOk ? 'is-ok' : ''}">${optLabel}: <strong>${val}</strong></span>`);
                        }
                    });
                }

                const priceText = [excl ? `税別: ${excl}` : '', incl ? `税込: ${incl}` : ''].filter(Boolean).join(' / ');

                partCards.push(`
                    <div class="latest-detail-part-card">
                        <div class="latest-detail-part-head">
                            <span class="latest-detail-part-group">${group.label}</span>
                            <span class="latest-detail-part-type">${typeLabel}</span>
                        </div>
                        <div class="latest-detail-part-main">
                            <span class="latest-detail-part-code">${partHtml}</span>
                            ${priceText ? `<span class="latest-detail-part-prices">${priceText}</span>` : ''}
                        </div>
                        ${optPills.length > 0 ? `<div class="latest-detail-part-opts">${optPills.join('')}</div>` : ''}
                    </div>
                `);
            } else {
                const text = formatCellText(item[col.key] || '');
                if (text) {
                    infoItems.push(`<div class="latest-detail-info-item"><span class="latest-detail-info-label">${col.label}</span><span class="latest-detail-info-val">${text}</span></div>`);
                }
            }
        });
    });

    const noteNums = parseNoteNumbers(item['notes']);
    const resolvedNotes = [];
    noteNums.forEach(numStr => {
        const label = formatNoteBadgeLabel(numStr);
        const text = noteSet?.[numStr];
        if (text) {
            resolvedNotes.push(`<li><span class="latest-detail-note-num">※${label}</span><span class="latest-detail-note-body">${formatNoteTextWithLinks(text)}</span></li>`);
        }
    });

    return `
        <div class="latest-detail-panel">
            ${infoItems.length > 0 ? `<div class="latest-detail-spec-strip">${infoItems.join('')}</div>` : ''}
            ${partCards.length > 0 ? `<div class="latest-detail-parts-grid">${partCards.join('')}</div>` : '<div class="latest-detail-empty">適合品番の価格・機能詳細はありません。</div>'}
            ${resolvedNotes.length > 0 ? `<div class="latest-detail-notes"><div class="latest-detail-notes-title">この車種の備考</div><ul>${resolvedNotes.join('')}</ul></div>` : ''}
        </div>
    `;
}

function cleanCarDisplayName(raw) {
    if (!raw) return '';
    return String(raw).replace(/\\r\\n|\\n|\r?\n/g, ' ').replace(/\s+/g, ' ').trim();
}

function extractDealerYearNum(yearStr) {
    if (!yearStr) return null;
    const m = String(yearStr).match(/(19\d{2}|20\d{2})/);
    return m ? parseInt(m[1], 10) : null;
}

function getLatestResultRangeHint(range, option) {
    if (option === 'dealer') {
        if (range === 'current') return '対象メーカーの最新モデル年を表示中';
        return 'すべてのモデル年を表示中';
    }
    if (range === 'current') return '現在販売中の現行モデルを表示中';
    return 'すべての年式を表示中';
}

/**
 * 結果バー内で使うコンパクトな検索付き車種コンボボックス
 */
function createResultCarCombobox(carList, initialValue, onSelectCar) {
    const wrapper = document.createElement('div');
    wrapper.className = 'searchable-combobox result-combobox';
    if (initialValue) wrapper.classList.add('has-value');
    wrapper._selectedValue = initialValue || '';

    wrapper.innerHTML = `
        <div class="combobox-input-wrap">
            <input type="text" id="latest-result-car-input" class="result-combobox-input" placeholder="車種名を入力・選択（例: プリウス, タント）" value="${initialValue || ''}" autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false">
            <button type="button" class="combobox-clear-btn" aria-label="車種をクリア" title="クリア" style="display: ${initialValue ? 'flex' : 'none'};">×</button>
            <button type="button" class="combobox-toggle-btn" aria-label="車種一覧を開く" title="一覧を開く">▾</button>
        </div>
        <ul class="combobox-dropdown" role="listbox" style="display: none;"></ul>
    `;

    const input = wrapper.querySelector('.result-combobox-input');
    const clearBtn = wrapper.querySelector('.combobox-clear-btn');
    const toggleBtn = wrapper.querySelector('.combobox-toggle-btn');
    const dropdown = wrapper.querySelector('.combobox-dropdown');

    let activeIndex = -1;
    let currentFiltered = [];

    const closeDropdown = (restoreValue = true) => {
        dropdown.style.display = 'none';
        wrapper.classList.remove('is-open');
        input.setAttribute('aria-expanded', 'false');
        activeIndex = -1;
        if (restoreValue) {
            input.value = wrapper._selectedValue;
            clearBtn.style.display = wrapper._selectedValue ? 'flex' : 'none';
        }
    };
    wrapper._closeDropdown = closeDropdown;

    const resetSelection = () => {
        wrapper._selectedValue = '';
        input.value = '';
        clearBtn.style.display = 'none';
        wrapper.classList.remove('has-value');
        closeDropdown(false);
    };
    wrapper._resetSelection = resetSelection;

    const selectValue = (val) => {
        wrapper._selectedValue = val;
        input.value = val;
        clearBtn.style.display = val ? 'flex' : 'none';
        wrapper.classList.toggle('has-value', Boolean(val));
        closeDropdown(false);
        onSelectCar(val);
    };

    const renderList = (queryText = '') => {
        const normQuery = normalizeFilterText(queryText).replace(/\s+/g, '');
        dropdown.innerHTML = '';
        currentFiltered = [];
        activeIndex = -1;

        if (normQuery === '') {
            currentFiltered.push({ value: '', label: 'すべての車種', isEmptyOption: true });
        }

        carList.forEach(car => {
            if (!normQuery || normalizeFilterText(car).replace(/\s+/g, '').includes(normQuery)) {
                currentFiltered.push({ value: car, label: car, isEmptyOption: false });
            }
        });

        if (currentFiltered.length === 0) {
            const emptyLi = document.createElement('li');
            emptyLi.className = 'combobox-no-match';
            emptyLi.textContent = '該当する車種が見つかりません';
            dropdown.appendChild(emptyLi);
            return;
        }

        currentFiltered.forEach((item, idx) => {
            const li = document.createElement('li');
            li.className = 'combobox-option';
            if (item.isEmptyOption) li.classList.add('is-empty-option');
            if (item.value === wrapper._selectedValue) li.classList.add('is-selected');
            li.setAttribute('role', 'option');
            li.textContent = item.label;
            li.addEventListener('click', (e) => {
                e.stopPropagation();
                selectValue(item.value);
            });
            dropdown.appendChild(li);
        });
    };

    const openDropdown = (showAll = false) => {
        document.querySelectorAll('.searchable-combobox.is-open').forEach(other => {
            if (other !== wrapper && typeof other._closeDropdown === 'function') {
                other._closeDropdown(true);
            }
        });
        renderList(showAll ? '' : input.value);
        dropdown.style.display = 'block';
        wrapper.classList.add('is-open');
        input.setAttribute('aria-expanded', 'true');
        const selectedEl = dropdown.querySelector('.combobox-option.is-selected');
        if (selectedEl) selectedEl.scrollIntoView({ block: 'nearest' });
    };

    const updateHighlight = () => {
        const items = dropdown.querySelectorAll('.combobox-option');
        items.forEach((el, idx) => {
            el.classList.toggle('is-active', idx === activeIndex);
            if (idx === activeIndex) el.scrollIntoView({ block: 'nearest' });
        });
    };

    input.addEventListener('focus', () => {
        openDropdown(true);
        if (input.value) input.select();
    });
    input.addEventListener('click', () => {
        if (!wrapper.classList.contains('is-open')) openDropdown(true);
    });
    input.addEventListener('input', () => {
        clearBtn.style.display = input.value ? 'flex' : 'none';
        openDropdown(false);
    });
    input.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (!wrapper.classList.contains('is-open')) openDropdown(false);
            if (currentFiltered.length > 0) {
                activeIndex = (activeIndex + 1) % currentFiltered.length;
                updateHighlight();
            }
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            if (!wrapper.classList.contains('is-open')) openDropdown(false);
            if (currentFiltered.length > 0) {
                activeIndex = (activeIndex - 1 + currentFiltered.length) % currentFiltered.length;
                updateHighlight();
            }
        } else if (e.key === 'Enter') {
            if (wrapper.classList.contains('is-open') && currentFiltered.length > 0) {
                e.preventDefault();
                const idx = activeIndex >= 0 ? activeIndex : 0;
                selectValue(currentFiltered[idx].value);
            }
        } else if (e.key === 'Escape') {
            e.preventDefault();
            closeDropdown(true);
            input.blur();
        } else if (e.key === 'Tab') {
            closeDropdown(true);
        }
    });
    clearBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        selectValue('');
    });
    toggleBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (wrapper.classList.contains('is-open')) {
            closeDropdown(true);
        } else {
            openDropdown(true);
            input.focus();
        }
    });

    wrapper._setOptions = (newCarList) => {
        carList = newCarList;
    };

    return wrapper;
}

function renderLatestQuickFilterBar({
    productKey,
    productName,
    maker,
    option,
    initialModel = '',
    initialYear = '',
    headerData,
    noteSet,
    allItems,
    loadedScope = 'current', // 'current' | 'model' | 'year' | 'full'
    availableCarNames = [],
    availableDealerYears = [],
    totalColSpan,
    onNeedFullData
}) {
    clearLatestQuickFilter();
    const resultEl = document.getElementById('result');
    const tableContainer = document.getElementById('results-table-container');
    if (!resultEl || !tableContainer) return;

    const nowYear = new Date().getFullYear();

    let itemsRef = allItems;
    let currentScope = loadedScope;
    let loadingFull = false;

    const computeMaxDealerYear = (list) => {
        let maxY = null;
        list.forEach(item => {
            const y = item._dealer_year ?? extractDealerYearNum(item.year);
            if (y !== null && (maxY === null || y > maxY)) maxY = y;
        });
        return maxY;
    };
    let maxDealerYear = option === 'dealer' ? computeMaxDealerYear(itemsRef) : null;

    // フォームで車種またはモデル年を指定した場合は「すべての年式」＋該当フィルタを自動入力した状態で開く
    let activeRange = (initialModel || initialYear) ? 'all' : 'current';
    let selectedCar = initialModel || '';
    let selectedCarIsPrefix = Boolean(initialModel);
    let selectedDealerYear = initialYear || '';
    let selectedFilterYear = '';
    let selectedFilterMonth = '';
    let keywordText = '';
    let allExpanded = false;

    const rangeLabels = option === 'dealer'
        ? { current: '最新モデル年', all: 'すべてのモデル年' }
        : { current: '現行のみ', all: 'すべての年式' };

    const bar = document.createElement('div');
    bar.id = 'latest-quick-filter-bar';
    bar.className = 'latest-quick-filter-bar';

    const summary = document.createElement('div');
    summary.className = 'latest-quick-summary';
    const optText = option === 'dealer' ? 'ディーラーオプション' : 'メーカーオプション';
    summary.innerHTML = `<span class="latest-summary-title"></span><span class="latest-summary-meta"></span>`;
    summary.querySelector('.latest-summary-title').textContent = `${productName} / ${maker}（${optText}）`;
    const countSpan = summary.querySelector('.latest-summary-meta');

    const expandAllBtn = document.createElement('button');
    expandAllBtn.type = 'button';
    expandAllBtn.className = 'result-expand-all-btn';
    expandAllBtn.textContent = '詳細をすべて展開 ▾';
    expandAllBtn.addEventListener('click', () => {
        allExpanded = !allExpanded;
        const mainRows = tableContainer.querySelectorAll('.result-table tbody tr.latest-main-row');
        mainRows.forEach(tr => {
            if (tr.style.display !== 'none' && typeof tr._setDetailOpen === 'function') {
                tr._setDetailOpen(allExpanded);
            }
        });
        expandAllBtn.textContent = allExpanded ? '詳細をすべて閉じる ▴' : '詳細をすべて展開 ▾';
    });
    summary.appendChild(expandAllBtn);

    const tipSpan = document.createElement('span');
    tipSpan.className = 'latest-summary-tip';
    summary.appendChild(tipSpan);
    bar.appendChild(summary);

    const filterBox = document.createElement('div');
    filterBox.className = 'result-filter-box result-filter-two-rows';

    // --- 1段目：車種・キーワード行 ---
    const row1 = document.createElement('div');
    row1.className = 'result-filter-row';

    const row1Label = document.createElement('span');
    row1Label.className = 'result-filter-label';
    row1Label.innerHTML = `<svg class="result-filter-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg><span>${option === 'dealer' ? '型番・品番' : '車種・品番'}</span>`;
    row1.appendChild(row1Label);

    const ensureFullDataLoaded = async () => {
        if (currentScope === 'full' || loadingFull || typeof onNeedFullData !== 'function') {
            return;
        }
        loadingFull = true;
        countSpan.textContent = '全データを読み込み中...';
        try {
            const fullItems = await onNeedFullData();
            if (Array.isArray(fullItems)) {
                itemsRef = fullItems;
                allSearchResultsCache = fullItems;
                currentScope = 'full';
                if (option === 'dealer') {
                    maxDealerYear = computeMaxDealerYear(itemsRef);
                }
                generateCompactLatestTable(itemsRef, headerData, productKey, maker, option, noteSet);
                refreshYearOptionsFromItems();
            }
        } finally {
            loadingFull = false;
        }
    };

    let carCombobox = null;
    if (option === 'maker') {
        const mergedCars = Array.from(new Set([
            ...availableCarNames,
            ...itemsRef.map(it => cleanCarDisplayName(it.car_model)).filter(Boolean)
        ])).sort((a, b) => a.localeCompare(b, 'ja'));

        carCombobox = createResultCarCombobox(mergedCars, selectedCar, async (val) => {
            selectedCar = val;
            selectedCarIsPrefix = false;
            // 別車種を選んだ、または車種をクリアした場合はメーカー全量へ拡張
            if (currentScope !== 'full' && val !== initialModel) {
                await ensureFullDataLoaded();
            }
            if (selectedCar && activeRange !== 'all') {
                setActiveRange('all');
            }
            applyLatestFilter();
        });
        row1.appendChild(carCombobox);
    }

    const inputWrap = document.createElement('div');
    inputWrap.className = 'latest-filter-input-wrap';

    const input = document.createElement('input');
    input.type = 'text';
    input.id = 'latest-table-filter-input';
    input.className = 'latest-filter-input';
    input.placeholder = option === 'dealer'
        ? 'モニター型番・品番で絞り込み（例: NSZN, MS-152）'
        : '型式・仕様・品番で絞り込み（例: ZVW60, FFT-229）';
    input.autocomplete = 'off';

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'result-filter-clear-btn';
    clearBtn.setAttribute('aria-label', 'キーワードをクリア');
    clearBtn.textContent = '×';
    clearBtn.style.display = 'none';

    input.addEventListener('input', () => {
        keywordText = input.value;
        clearBtn.style.display = keywordText ? 'flex' : 'none';
        applyLatestFilter();
    });
    clearBtn.addEventListener('click', () => {
        input.value = '';
        keywordText = '';
        clearBtn.style.display = 'none';
        applyLatestFilter();
        input.focus();
    });

    inputWrap.appendChild(input);
    inputWrap.appendChild(clearBtn);
    row1.appendChild(inputWrap);
    filterBox.appendChild(row1);

    // --- 2段目：現行 / すべての年式 ＋ 年式窓 ---
    const row2 = document.createElement('div');
    row2.className = 'result-filter-row';

    const row2Label = document.createElement('span');
    row2Label.className = 'result-filter-label';
    row2Label.textContent = option === 'dealer' ? 'モデル年' : '年式';
    row2.appendChild(row2Label);

    const rangeBtnGroup = document.createElement('div');
    rangeBtnGroup.className = 'result-range-btn-group is-two';
    rangeBtnGroup.setAttribute('role', 'group');
    rangeBtnGroup.setAttribute('aria-label', '表示範囲の切替');

    const setActiveRange = (newRange) => {
        activeRange = newRange;
        rangeBtnGroup.querySelectorAll('.result-range-btn').forEach(b => {
            b.classList.toggle('active', b.dataset.range === activeRange);
        });
    };

    let dealerYearSelect = null;
    let yearSelect = null;
    let monthSelect = null;

    [
        { key: 'current', text: rangeLabels.current },
        { key: 'all', text: rangeLabels.all }
    ].forEach(r => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `result-range-btn ${r.key === activeRange ? 'active' : ''}`;
        btn.dataset.range = r.key;
        btn.textContent = r.text;
        btn.addEventListener('click', async () => {
            if (activeRange === r.key) return;
            setActiveRange(r.key);
            if (r.key === 'all' && currentScope === 'current') {
                await ensureFullDataLoaded();
            }
            if (r.key === 'current') {
                selectedFilterYear = '';
                selectedFilterMonth = '';
                selectedDealerYear = '';
                if (yearSelect) yearSelect.value = '';
                if (monthSelect) {
                    monthSelect.value = '';
                    monthSelect.disabled = true;
                }
                if (dealerYearSelect) dealerYearSelect.value = '';
            }
            applyLatestFilter();
        });
        rangeBtnGroup.appendChild(btn);
    });
    row2.appendChild(rangeBtnGroup);

    const refreshYearOptionsFromItems = () => {
        if (option === 'maker' && yearSelect) {
            let minY = null;
            let maxY = null;
            let hasCur = false;
            itemsRef.forEach(it => {
                const sy = extractDateYear(it.start_date);
                const ey = extractDateYear(it.end_date);
                if (sy !== null && (minY === null || sy < minY)) minY = sy;
                if (!it.end_date || String(it.end_date).trim() === '') {
                    hasCur = true;
                } else if (ey !== null && (maxY === null || ey > maxY)) {
                    maxY = ey;
                }
            });
            // 未全件ロード(currentのみ)時は2000年まで選べるようにし、model/full時は実データの年代範囲を使用
            const upperY = hasCur ? Math.max(nowYear, maxY || nowYear) : (maxY || nowYear);
            const lowerY = (currentScope === 'full' || currentScope === 'model')
                ? (minY !== null ? Math.min(minY, upperY) : 2000)
                : 2000;
            const prevVal = selectedFilterYear;
            yearSelect.innerHTML = '<option value="">年式（すべて）</option>';
            for (let y = upperY; y >= lowerY; y--) {
                const opt = document.createElement('option');
                opt.value = String(y);
                opt.textContent = formatJapaneseEraYear(y);
                yearSelect.appendChild(opt);
            }
            if (prevVal && parseInt(prevVal, 10) >= lowerY && parseInt(prevVal, 10) <= upperY) {
                yearSelect.value = prevVal;
            }
        } else if (option === 'dealer' && dealerYearSelect) {
            const years = [...new Set([
                ...availableDealerYears,
                ...itemsRef.map(it => it._dealer_year ?? extractDealerYearNum(it.year)).filter(Boolean)
            ])].sort((a, b) => b - a);
            const prevVal = selectedDealerYear;
            dealerYearSelect.innerHTML = '<option value="">モデル年（すべて）</option>';
            years.forEach(y => {
                const opt = document.createElement('option');
                opt.value = String(y);
                opt.textContent = formatJapaneseEraYear(y);
                dealerYearSelect.appendChild(opt);
            });
            if (prevVal) dealerYearSelect.value = prevVal;
        }
    };

    if (option === 'maker') {
        const yearGroup = document.createElement('div');
        yearGroup.className = 'result-year-filter-group';

        yearSelect = document.createElement('select');
        yearSelect.id = 'latest-result-year-filter';
        yearSelect.className = 'result-filter-select';
        yearSelect.setAttribute('aria-label', '年式（年）で絞り込み');

        const slash = document.createElement('span');
        slash.className = 'result-year-slash';
        slash.textContent = '/';

        monthSelect = document.createElement('select');
        monthSelect.id = 'latest-result-month-filter';
        monthSelect.className = 'result-filter-select result-filter-month';
        monthSelect.setAttribute('aria-label', '年式（月）で絞り込み');
        monthSelect.disabled = true;
        monthSelect.innerHTML = '<option value="">月</option>';
        for (let m = 1; m <= 12; m++) {
            const opt = document.createElement('option');
            opt.value = String(m);
            opt.textContent = `${m}月`;
            monthSelect.appendChild(opt);
        }

        yearSelect.addEventListener('change', async () => {
            selectedFilterYear = yearSelect.value;
            if (!selectedFilterYear) {
                selectedFilterMonth = '';
                monthSelect.value = '';
                monthSelect.disabled = true;
            } else {
                monthSelect.disabled = false;
                if (currentScope === 'current') {
                    await ensureFullDataLoaded();
                }
                if (activeRange !== 'all') {
                    setActiveRange('all');
                }
            }
            applyLatestFilter();
        });
        monthSelect.addEventListener('change', () => {
            selectedFilterMonth = monthSelect.value;
            applyLatestFilter();
        });

        yearGroup.appendChild(yearSelect);
        yearGroup.appendChild(slash);
        yearGroup.appendChild(monthSelect);
        row2.appendChild(yearGroup);
    } else {
        dealerYearSelect = document.createElement('select');
        dealerYearSelect.id = 'latest-result-dealer-year-filter';
        dealerYearSelect.className = 'result-filter-select';
        dealerYearSelect.setAttribute('aria-label', 'モデル年で絞り込み');
        dealerYearSelect.addEventListener('change', async () => {
            selectedDealerYear = dealerYearSelect.value;
            if (selectedDealerYear) {
                if (currentScope !== 'full' && selectedDealerYear !== initialYear) {
                    await ensureFullDataLoaded();
                }
                if (activeRange !== 'all') {
                    setActiveRange('all');
                }
            } else if (currentScope === 'year') {
                await ensureFullDataLoaded();
            }
            applyLatestFilter();
        });
        row2.appendChild(dealerYearSelect);
    }

    refreshYearOptionsFromItems();

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'result-filter-reset-btn';
    resetBtn.textContent = '絞り込み解除';
    resetBtn.style.display = 'none';
    resetBtn.addEventListener('click', async () => {
        selectedCar = '';
        selectedCarIsPrefix = false;
        selectedDealerYear = '';
        selectedFilterYear = '';
        selectedFilterMonth = '';
        if (carCombobox && typeof carCombobox._resetSelection === 'function') carCombobox._resetSelection();
        if (dealerYearSelect) dealerYearSelect.value = '';
        if (yearSelect) yearSelect.value = '';
        if (monthSelect) {
            monthSelect.value = '';
            monthSelect.disabled = true;
        }
        input.value = '';
        keywordText = '';
        clearBtn.style.display = 'none';
        if ((initialModel || initialYear) && currentScope !== 'full') {
            await ensureFullDataLoaded();
        }
        applyLatestFilter();
    });
    row2.appendChild(resetBtn);

    filterBox.appendChild(row2);
    bar.appendChild(filterBox);
    resultEl.insertBefore(bar, tableContainer);

    const matchesRange = (item, range) => {
        if (range === 'all') return true;
        if (option === 'dealer') {
            const y = item._dealer_year ?? extractDealerYearNum(item.year);
            return maxDealerYear !== null && y === maxDealerYear;
        }
        return Boolean(item._is_current);
    };

    const applyLatestFilter = () => {
        const keywords = normalizeFilterText(keywordText).split(/\s+/).filter(Boolean);
        const mainRows = tableContainer.querySelectorAll('.result-table tbody tr.latest-main-row');
        const tbody = tableContainer.querySelector('.result-table tbody');

        const existingEmpty = tbody?.querySelector('.latest-inline-empty-row');
        if (existingEmpty) existingEmpty.remove();

        allExpanded = false;
        expandAllBtn.textContent = '詳細をすべて展開 ▾';

        let rangeTotal = 0;
        let visible = 0;
        const visibleItems = [];
        const visibleMainRows = [];
        const normSelectedCar = selectedCar ? normalizeFilterText(selectedCar).replace(/\s+/g, '') : '';

        mainRows.forEach(tr => {
            const idx = parseInt(tr.dataset.rowIndex, 10);
            const item = itemsRef[idx];

            const inRange = matchesRange(item, activeRange);
            if (inRange) rangeTotal++;

            let subOk = true;
            if (option === 'maker' && selectedCar) {
                const rowNormCar = normalizeFilterText(tr.dataset.carDisplay).replace(/\s+/g, '');
                subOk = selectedCarIsPrefix
                    ? rowNormCar.startsWith(normSelectedCar)
                    : (tr.dataset.carDisplay === selectedCar || rowNormCar === normSelectedCar);
            } else if (option === 'dealer' && selectedDealerYear) {
                subOk = (String(item._dealer_year ?? extractDealerYearNum(item.year) ?? '') === selectedDealerYear);
            }

            const yearOk = option !== 'maker' || rowMatchesYearMonth(item?.start_date, item?.end_date, selectedFilterYear, selectedFilterMonth);

            let kwOk = true;
            if (keywords.length > 0) {
                const text = tr.dataset.searchText || normalizeFilterText(tr.textContent);
                kwOk = keywords.every(kw => text.includes(kw));
            }

            const ok = inRange && subOk && yearOk && kwOk;
            tr.style.display = ok ? '' : 'none';
            tr.classList.toggle('is-zebra', ok && (visible % 2 === 1));

            if (!ok && typeof tr._setDetailOpen === 'function') {
                tr._setDetailOpen(false);
            }
            if (ok) {
                visible++;
                visibleMainRows.push(tr);
                if (item) visibleItems.push(item);
            }
        });

        // 常に折りたたんだ状態で一覧性を維持（左端の「▶ 詳細」または上部「詳細をすべて展開」で開閉）
        visibleMainRows.forEach(tr => {
            if (typeof tr._setDetailOpen === 'function') {
                tr._setDetailOpen(false);
            }
        });
        allExpanded = false;
        expandAllBtn.textContent = '詳細をすべて展開 ▾';

        if (visible === 0 && tbody) {
            const emptyTr = document.createElement('tr');
            emptyTr.className = 'latest-inline-empty-row';
            const emptyTd = document.createElement('td');
            emptyTd.setAttribute('colspan', String(totalColSpan));
            emptyTd.className = 'latest-inline-empty-cell';

            const msg = document.createElement('span');
            msg.textContent = (selectedCar || selectedDealerYear || selectedFilterYear || keywords.length > 0)
                ? `「${rangeLabels[activeRange]}」内で条件に一致するデータがありません。`
                : `「${rangeLabels[activeRange]}」に該当するデータはありません。`;
            emptyTd.appendChild(msg);

            if (activeRange !== 'all') {
                const switchBtn = document.createElement('button');
                switchBtn.type = 'button';
                switchBtn.className = 'latest-inline-switch-btn';
                switchBtn.textContent = `「${rangeLabels.all}」に切り替えて表示する`;
                switchBtn.addEventListener('click', async () => {
                    setActiveRange('all');
                    if (currentScope === 'current') {
                        await ensureFullDataLoaded();
                    }
                    applyLatestFilter();
                });
                emptyTd.appendChild(switchBtn);
            }

            emptyTr.appendChild(emptyTd);
            tbody.appendChild(emptyTr);
        }

        const hasSubOrKw = !!(selectedCar || selectedDealerYear || selectedFilterYear || keywords.length > 0);
        resetBtn.style.display = hasSubOrKw ? 'inline-flex' : 'none';
        expandAllBtn.style.display = visible > 0 ? 'inline-flex' : 'none';

        const rLabel = rangeLabels[activeRange] || '';
        countSpan.textContent = hasSubOrKw
            ? `${rLabel}：${visible} / ${rangeTotal} 件を表示中`
            : `${rLabel}：全 ${visible} 件`;

        tipSpan.textContent = `※ ${getLatestResultRangeHint(activeRange, option)} ／ 行クリックで価格・機能・備考の詳細を展開`;

        setPdfExportState({
            mode: 'compact',
            items: visibleItems,
            headerData,
            productKey,
            maker
        });

        const exportPdfButton = document.getElementById('export-pdf-button');
        if (exportPdfButton) {
            exportPdfButton.disabled = visibleItems.length === 0;
        }

        displayNotes(visibleItems, productKey);
    };

    applyLatestFilter();
}

function generateCompactLatestTable(data, headerData, productKey, maker, option, noteSet) {
    const tableContainer = document.getElementById('results-table-container');
    if (tableContainer) {
        tableContainer.classList.remove('reverse-mode');
        tableContainer.classList.add('latest-compact-mode');
    }

    const reverseWrapper = document.getElementById('reverse-results-wrapper');
    if (reverseWrapper) {
        reverseWrapper.remove();
    }

    let table = document.querySelector('.result-table');
    if (!table && tableContainer) {
        tableContainer.innerHTML = '<table class="result-table"><thead></thead><tbody></tbody></table>';
        table = document.querySelector('.result-table');
    }
    if (!table) return;
    table.style.display = '';
    table.classList.add('latest-compact-table');

    let thead = table.querySelector('thead');
    let tbody = table.querySelector('tbody');
    if (!thead || !tbody) {
        table.innerHTML = '<thead></thead><tbody></tbody>';
        thead = table.querySelector('thead');
        tbody = table.querySelector('tbody');
    }

    thead.innerHTML = '';
    tbody.innerHTML = '';

    const allColumns = headerData.flatMap(header => header.subHeaders);
    const totalColSpan = allColumns.length + 2; // 保存 + 全カラム + 詳細

    // 1段目グループヘッダー（左端に保存＋詳細の2列）
    const mainHeaderRow = document.createElement('tr');
    const emptyLeftTh = document.createElement('th');
    emptyLeftTh.textContent = '';
    emptyLeftTh.setAttribute('colspan', '2');
    mainHeaderRow.appendChild(emptyLeftTh);

    headerData.forEach(header => {
        const th = document.createElement('th');
        th.textContent = header.label;
        th.setAttribute('colspan', header.subHeaders.length);
        mainHeaderRow.appendChild(th);
    });
    thead.appendChild(mainHeaderRow);

    // 2段目カラムヘッダー（左端：保存 → 詳細 → 各データ列）
    const subHeaderRow = document.createElement('tr');
    const checkboxTh = document.createElement('th');
    checkboxTh.textContent = '保存';
    checkboxTh.className = 'compact-col-save';
    subHeaderRow.appendChild(checkboxTh);

    const detailTh = document.createElement('th');
    detailTh.textContent = '詳細';
    detailTh.className = 'compact-col-detail';
    subHeaderRow.appendChild(detailTh);

    headerData.forEach(header => {
        header.subHeaders.forEach(subHeader => {
            const th = document.createElement('th');
            th.textContent = resolveSubHeaderLabel(subHeader, maker);
            if (subHeader.priceKeys) {
                th.className = 'compact-col-part-head';
            } else if (subHeader.key === 'specification' || subHeader.key === 'features') {
                th.className = 'compact-col-spec';
            } else if (subHeader.key === 'car_model') {
                th.className = 'compact-col-car';
            } else if (subHeader.key === 'print_date') {
                th.className = 'compact-col-date';
            } else if (subHeader.key === 'model_number') {
                th.className = 'compact-col-model-num';
            } else if (subHeader.key === 'notes') {
                th.className = 'compact-col-notes';
            }
            subHeaderRow.appendChild(th);
        });
    });
    thead.appendChild(subHeaderRow);

    const savedData = getSavedItemsMap();

    data.forEach((item, idx) => {
        const row = document.createElement('tr');
        row.className = 'latest-main-row';
        row.dataset.rowIndex = String(idx);

        // クイック絞り込み用の全文テキスト（省略される仕様・品番・省略表記展開済みの型式含む）
        const searchablePieces = allColumns.map(c => item[c.key] || '');
        if (item.model_number) {
            searchablePieces.push(expandModelNumbersForSearch(item.model_number));
        }
        row.dataset.searchText = normalizeFilterText(searchablePieces.join(' '));
        row.dataset.carDisplay = cleanCarDisplayName(item.car_model || '');

        // 1. 保存チェックボックス
        const checkTd = document.createElement('td');
        checkTd.className = 'compact-col-save';
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.className = 'save-checkbox';
        const rowId = getRowUniqueId(item);
        checkbox.id = `checkbox-${rowId.replace(/[^a-zA-Z0-9-]/g, '_')}`;
        checkbox.dataset.rowId = rowId;
        checkbox.dataset.productName = productKey;
        checkbox.checked = !!(savedData[productKey] && savedData[productKey].items[rowId]);
        checkbox.addEventListener('change', handleCheckboxChange);
        checkTd.appendChild(checkbox);
        row.appendChild(checkTd);

        // 2. 左端に詳細トグルボタン（画面幅に関わらず必ず視界に入る位置）
        const detailTd = document.createElement('td');
        detailTd.className = 'compact-col-detail';
        const toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.className = 'latest-detail-toggle-btn';
        toggleBtn.textContent = '▶ 詳細';
        toggleBtn.setAttribute('aria-expanded', 'false');
        detailTd.appendChild(toggleBtn);
        row.appendChild(detailTd);

        // 3. 各カラム（品番列は品番リンクのみ、車名に現行バッジ）
        allColumns.forEach(col => {
            const td = document.createElement('td');
            if (col.priceKeys) {
                const rawVal = (item[col.key] || '').trim();
                td.className = 'compact-col-part';
                if (!rawVal || rawVal === '-') {
                    td.innerHTML = '<span class="compact-empty">-</span>';
                } else if (rawVal === '←') {
                    td.innerHTML = '<span class="compact-arrow">←</span>';
                } else {
                    td.innerHTML = renderPartNumberWithLinks(rawVal);
                }
            } else if (col.key === 'notes') {
                td.className = 'compact-col-notes';
                td.innerHTML = buildCompactNotesHtml(item);
            } else if (col.key === 'car_model') {
                td.className = 'compact-col-car';
                const badgeHtml = (option === 'maker' && item._is_current)
                    ? '<span class="latest-gen-badge is-current">現行</span>'
                    : '';
                td.innerHTML = `<div class="compact-car-cell"><span class="compact-car-name">${formatCellText(item[col.key] || '')}</span>${badgeHtml}</div>`;
            } else if (col.key === 'specification' || col.key === 'features') {
                td.className = 'compact-col-spec';
                td.innerHTML = `<div class="compact-spec-cell">${formatCellText(item[col.key] || '')}</div>`;
            } else if (col.key === 'print_date') {
                td.className = 'compact-col-date';
                td.innerHTML = formatCellText(item[col.key] || '');
            } else if (col.key === 'model_number') {
                td.className = 'compact-col-model-num';
                td.innerHTML = formatCellText(item[col.key] || '');
            } else {
                td.innerHTML = formatCellText(item[col.key] || '');
            }
            row.appendChild(td);
        });

        // 展開用の詳細行（初期は非表示、初回展開時に中身を構築）
        const detailRow = document.createElement('tr');
        detailRow.className = 'latest-detail-row';
        detailRow.dataset.rowIndex = String(idx);
        detailRow.style.display = 'none';

        const detailCell = document.createElement('td');
        detailCell.setAttribute('colspan', String(totalColSpan));
        detailCell.className = 'latest-detail-cell';
        detailRow.appendChild(detailCell);

        let detailRendered = false;
        const setDetailOpen = (opening) => {
            if (opening && !detailRendered) {
                detailCell.innerHTML = buildDetailPanelHtml(item, headerData, maker, noteSet);
                detailRendered = true;
            }
            detailRow.style.display = opening ? 'table-row' : 'none';
            row.classList.toggle('is-open', opening);
            toggleBtn.textContent = opening ? '▼ 閉じる' : '▶ 詳細';
            toggleBtn.setAttribute('aria-expanded', String(opening));
        };
        row._setDetailOpen = setDetailOpen;

        const toggleDetail = () => {
            setDetailOpen(detailRow.style.display === 'none');
        };

        toggleBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            toggleDetail();
        });

        row.addEventListener('click', (e) => {
            if (e.target.closest('a, input, label, button')) return;
            toggleDetail();
        });

        tbody.appendChild(row);
        tbody.appendChild(detailRow);
    });
}

let latestRequestSeq = 0;

export async function handleLatestSearchResults({ productKey, productName, option, maker, initialModel = '', initialYear = '' }, headerData, pdfPath) {
    const reqSeq = ++latestRequestSeq;
    const tableContainer = document.getElementById('results-table-container');
    const exportPdfButton = document.getElementById('export-pdf-button');
    const messageContainer = document.getElementById('message-container');
    const pdfLinkContainer = document.getElementById('pdf-link-container');

    clearLatestQuickFilter();

    if (messageContainer) {
        const targetLabel = initialModel ? `${maker} ${initialModel}` : (initialYear ? `${maker} ${initialYear}年` : maker);
        messageContainer.textContent = `${targetLabel}の適合情報を読み込み中...`;
        messageContainer.style.display = 'block';
    }
    if (tableContainer) {
        tableContainer.style.display = 'none';
        if (exportPdfButton) {
            exportPdfButton.style.display = 'none';
            exportPdfButton.disabled = true;
        }
    }

    updatePdfLink(pdfLinkContainer, pdfPath);
    allSearchResultsCache = [];
    currentHeaderData = headerData;

    try {
        await loadProductUrlMap();

        // DB負荷を抑えるため、必要最小限のクエリを発行：
        // - 車種 / モデル年指定あり → 該当車種・年代のみ SQL 絞込取得（range=full）
        // - メーカーのみ指定 → 現行モデルのみ SQL 絞込取得（range=current）。「すべての年式」等へ切替時に遅延ロード
        const hasSubQuery = Boolean(initialModel || initialYear);
        const apiParams = {
            product: productKey,
            option,
            maker,
            range: hasSubQuery ? 'full' : 'current'
        };
        if (initialModel) apiParams.model = initialModel;
        if (initialYear) apiParams.year = initialYear;

        const [response, noteMap, carModelMap, monitorMap] = await Promise.all([
            getCompatibilityData(LATEST_MATCH_API_URL, apiParams),
            initializeAndGetMapNotes(),
            option === 'maker' ? initializeAndGetCarModel() : Promise.resolve({}),
            option === 'dealer' ? initializeAndGetMonitorNumber() : Promise.resolve({})
        ]);
        if (reqSeq !== latestRequestSeq || !document.getElementById('product-select')) return;
        const items = (response && Array.isArray(response.items)) ? response.items : [];
        allSearchResultsCache = items;

        const availableCarNames = option === 'maker' ? (carModelMap[maker] || []) : [];
        const availableDealerYears = option === 'dealer'
            ? [...new Set((monitorMap[maker] || []).map(it => extractDealerYearNum(it.year)).filter(Boolean))]
            : [];

        const noteSet = noteMap[productKey] || {};
        const totalColSpan = headerData.flatMap(h => h.subHeaders).length + 2;

        // 現行0件でも「すべての年式」へ切り替えられるよう、メーカー単位検索時はバー＋空テーブルを表示
        if (items.length > 0 || !hasSubQuery) {
            if (messageContainer) messageContainer.style.display = 'none';
            generateCompactLatestTable(items, headerData, productKey, maker, option, noteSet);

            renderLatestQuickFilterBar({
                productKey,
                productName,
                maker,
                option,
                initialModel,
                initialYear,
                headerData,
                noteSet,
                allItems: items,
                loadedScope: initialModel ? 'model' : (initialYear ? 'year' : 'current'),
                availableCarNames,
                availableDealerYears,
                totalColSpan,
                onNeedFullData: async () => {
                    const fullRes = await getCompatibilityData(LATEST_MATCH_API_URL, {
                        product: productKey,
                        option,
                        maker,
                        range: 'full'
                    });
                    return (fullRes && Array.isArray(fullRes.items)) ? fullRes.items : [];
                }
            });

            if (tableContainer) {
                tableContainer.style.display = 'block';
                if (exportPdfButton) {
                    exportPdfButton.style.display = 'block';
                    exportPdfButton.disabled = items.length === 0;
                }
            }
        } else {
            if (messageContainer) {
                const subText = initialModel ? ` / ${initialModel}` : (initialYear ? ` / ${initialYear}年` : '');
                messageContainer.textContent = `「${productName} / ${maker}${subText}」に該当する適合データはありませんでした。`;
                messageContainer.style.display = 'block';
            }
            if (tableContainer) {
                tableContainer.style.display = 'none';
                if (exportPdfButton) {
                    exportPdfButton.style.display = 'none';
                    exportPdfButton.disabled = true;
                }
            }
            displayNotes([], null);
        }
    } catch (error) {
        if (reqSeq !== latestRequestSeq || !document.getElementById('product-select')) return;
        if (messageContainer) {
            messageContainer.textContent = `読み込み中にエラーが発生しました: ${error.message}`;
            messageContainer.style.display = 'block';
        }
        if (tableContainer) {
            tableContainer.style.display = 'none';
            if (exportPdfButton) {
                exportPdfButton.style.display = 'none';
                exportPdfButton.disabled = true;
            }
        }
    } finally {
        if (reqSeq === latestRequestSeq && document.getElementById('product-select')) {
            scrollToResultArea();
        }
    }
}

function formatJapaneseEraYear(year) {
    if (year >= 2020) return `R${year - 2018} / ${year}年`;
    if (year === 2019) return `R1(H31) / 2019年`;
    if (year >= 1989) return `H${year - 1988} / ${year}年`;
    return `${year}年`;
}

function extractDateYear(dateStr) {
    if (!dateStr) return null;
    const m = String(dateStr).match(/^(\d{4})/);
    return m ? parseInt(m[1], 10) : null;
}

function rowMatchesYearMonth(startDate, endDate, filterYear, filterMonth) {
    if (!filterYear) return true;
    const s = (startDate || '').trim();
    const e = (endDate || '').trim();
    const y = String(filterYear);

    if (filterMonth) {
        const m = String(filterMonth).padStart(2, '0');
        const target = `${y}-${m}-01`;
        if (s && s > target) return false;
        if (e && e < target) return false;
        return true;
    }

    // 年のみ指定時は、その年のいずれかの月と期間が重なる行を表示（モデルチェンジ年の取りこぼし防止）
    const yearStart = `${y}-01-01`;
    const yearEnd = `${y}-12-31`;
    if (s && s > yearEnd) return false;
    if (e && e < yearStart) return false;
    return true;
}

function renderStandardQuickFilterBar({
    productKey,
    productName,
    maker,
    model,
    year,
    option,
    directInput,
    headerData,
    totalCount,
    items = []
}) {
    clearLatestQuickFilter();
    const resultEl = document.getElementById('result');
    const tableContainer = document.getElementById('results-table-container');
    if (!resultEl || !tableContainer) return;

    const isMaker = option === 'maker';
    let activeRange = 'all'; // 直接入力は指定型式・品番の全世代を表示するのが自然
    let allExpanded = false;

    const bar = document.createElement('div');
    bar.id = 'latest-quick-filter-bar';
    bar.className = 'latest-quick-filter-bar';

    const summary = document.createElement('div');
    summary.className = 'latest-quick-summary';
    const prefix = productName ? `${productName} / ` : '';
    let titleText;
    if (isMaker) {
        if (directInput) {
            titleText = `${prefix}型式「${directInput}」（メーカーオプション）`;
        } else {
            const parts = [maker, model].filter(Boolean);
            titleText = `${prefix}${parts.join(' / ')}（メーカーオプション）`;
        }
    } else {
        if (directInput) {
            titleText = `${prefix}モニター品番「${directInput}」（ディーラーオプション）`;
        } else {
            const parts = [];
            if (maker) parts.push(maker);
            if (year) parts.push(`${year}年モデル`);
            titleText = parts.length > 0
                ? `${prefix}${parts.join(' / ')}（ディーラーオプション）`
                : `${prefix}ディーラーオプション検索結果`;
        }
    }
    summary.innerHTML = `<span class="latest-summary-title"></span><span class="latest-summary-meta"></span>`;
    summary.querySelector('.latest-summary-title').textContent = titleText;
    const countSpan = summary.querySelector('.latest-summary-meta');
    countSpan.textContent = `全 ${totalCount} 件`;

    const expandAllBtn = document.createElement('button');
    expandAllBtn.type = 'button';
    expandAllBtn.className = 'result-expand-all-btn';
    expandAllBtn.textContent = '詳細をすべて展開 ▾';
    expandAllBtn.addEventListener('click', () => {
        allExpanded = !allExpanded;
        const mainRows = tableContainer.querySelectorAll('.result-table tbody tr.latest-main-row');
        mainRows.forEach(tr => {
            if (tr.style.display !== 'none' && typeof tr._setDetailOpen === 'function') {
                tr._setDetailOpen(allExpanded);
            }
        });
        expandAllBtn.textContent = allExpanded ? '詳細をすべて閉じる ▴' : '詳細をすべて展開 ▾';
    });
    summary.appendChild(expandAllBtn);

    const tipSpan = document.createElement('span');
    tipSpan.className = 'latest-summary-tip';
    tipSpan.textContent = '※ 行クリックで価格・機能・備考の詳細を展開';
    summary.appendChild(tipSpan);

    bar.appendChild(summary);

    const filterBox = document.createElement('div');
    filterBox.className = 'result-filter-box';

    const label = document.createElement('label');
    label.className = 'result-filter-label';
    label.innerHTML = `<svg class="result-filter-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg><span>結果内絞り込み</span>`;
    filterBox.appendChild(label);

    let rangeBtnGroup = null;
    let yearSelect = null;
    let monthSelect = null;
    let resetBtn = null;

    const setActiveRange = (newRange) => {
        activeRange = newRange;
        if (rangeBtnGroup) {
            rangeBtnGroup.querySelectorAll('.result-range-btn').forEach(b => {
                b.classList.toggle('active', b.dataset.range === activeRange);
            });
        }
    };

    const applyFilter = () => {
        const selectedYear = yearSelect ? yearSelect.value : '';
        const selectedMonth = (yearSelect && selectedYear && monthSelect) ? monthSelect.value : '';
        const rawVal = input.value;
        const keywords = normalizeFilterText(rawVal).split(/\s+/).filter(Boolean);

        clearBtn.style.display = rawVal ? 'flex' : 'none';
        if (monthSelect) {
            monthSelect.disabled = !selectedYear;
            if (!selectedYear) monthSelect.value = '';
        }
        const hasAnyFilter = !!(selectedYear || keywords.length > 0 || (isMaker && activeRange === 'current'));
        if (resetBtn) {
            resetBtn.style.display = hasAnyFilter ? 'inline-flex' : 'none';
        }

        const rows = tableContainer.querySelectorAll('.result-table tbody tr.latest-main-row');
        let visible = 0;
        const visibleItems = [];
        rows.forEach(tr => {
            const idx = parseInt(tr.dataset.rowIndex, 10);
            const item = items[idx];
            const rangeOk = !isMaker || activeRange === 'all' || Boolean(item?._is_current);
            const yearOk = !isMaker || rowMatchesYearMonth(item?.start_date, item?.end_date, selectedYear, selectedMonth);
            let kwOk = true;
            if (keywords.length > 0) {
                const text = tr.dataset.searchText || normalizeFilterText(tr.textContent);
                kwOk = keywords.every(kw => text.includes(kw));
            }
            const ok = rangeOk && yearOk && kwOk;
            tr.style.display = ok ? '' : 'none';
            tr.classList.toggle('is-zebra', ok && (visible % 2 === 1));
            if (!ok && typeof tr._setDetailOpen === 'function') {
                tr._setDetailOpen(false);
            }
            if (ok) {
                visible++;
                if (item) visibleItems.push(item);
            }
        });

        expandAllBtn.style.display = visible > 0 ? 'inline-flex' : 'none';

        countSpan.textContent = hasAnyFilter
            ? `${visible} / ${totalCount} 件を表示中`
            : `全 ${totalCount} 件`;

        setPdfExportState({
            mode: 'compact',
            items: visibleItems,
            headerData,
            productKey,
            maker: maker || ''
        });

        const exportPdfButton = document.getElementById('export-pdf-button');
        if (exportPdfButton) {
            exportPdfButton.disabled = visibleItems.length === 0;
        }

        displayNotes(visibleItems, productKey);
    };

    // メーカーオプション時は「現行のみ / すべての年式」＋「年 / 月」フィルタを配置
    if (isMaker) {
        rangeBtnGroup = document.createElement('div');
        rangeBtnGroup.className = 'result-range-btn-group is-two';
        rangeBtnGroup.setAttribute('role', 'group');
        rangeBtnGroup.setAttribute('aria-label', '表示範囲の切替');
        [
            { key: 'current', text: '現行のみ' },
            { key: 'all', text: 'すべての年式' }
        ].forEach(r => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `result-range-btn ${r.key === activeRange ? 'active' : ''}`;
            btn.dataset.range = r.key;
            btn.textContent = r.text;
            btn.addEventListener('click', () => {
                if (activeRange === r.key) return;
                setActiveRange(r.key);
                if (r.key === 'current' && yearSelect) {
                    yearSelect.value = '';
                    if (monthSelect) {
                        monthSelect.value = '';
                        monthSelect.disabled = true;
                    }
                }
                applyFilter();
            });
            rangeBtnGroup.appendChild(btn);
        });
        filterBox.appendChild(rangeBtnGroup);

        const currentYear = new Date().getFullYear();
        let minYear = null;
        let maxYear = null;
        let hasCurrent = false;

        items.forEach(item => {
            const sy = extractDateYear(item.start_date);
            const ey = extractDateYear(item.end_date);
            if (sy !== null && (minYear === null || sy < minYear)) minYear = sy;
            if (!item.end_date || String(item.end_date).trim() === '') {
                hasCurrent = true;
            } else if (ey !== null && (maxYear === null || ey > maxYear)) {
                maxYear = ey;
            }
        });

        const upperYear = hasCurrent ? Math.max(currentYear, maxYear || currentYear) : (maxYear || currentYear);
        const lowerYear = minYear !== null ? Math.min(minYear, upperYear) : 2000;

        const yearGroup = document.createElement('div');
        yearGroup.className = 'result-year-filter-group';

        yearSelect = document.createElement('select');
        yearSelect.id = 'result-year-filter';
        yearSelect.className = 'result-filter-select';
        yearSelect.setAttribute('aria-label', '年式（年）で絞り込み');
        yearSelect.innerHTML = '<option value="">年式（すべて）</option>';
        for (let y = upperYear; y >= lowerYear; y--) {
            const opt = document.createElement('option');
            opt.value = String(y);
            opt.textContent = formatJapaneseEraYear(y);
            yearSelect.appendChild(opt);
        }

        const slash = document.createElement('span');
        slash.className = 'result-year-slash';
        slash.textContent = '/';

        monthSelect = document.createElement('select');
        monthSelect.id = 'result-month-filter';
        monthSelect.className = 'result-filter-select result-filter-month';
        monthSelect.setAttribute('aria-label', '年式（月）で絞り込み');
        monthSelect.disabled = true;
        monthSelect.innerHTML = '<option value="">月</option>';
        for (let m = 1; m <= 12; m++) {
            const opt = document.createElement('option');
            opt.value = String(m);
            opt.textContent = `${m}月`;
            monthSelect.appendChild(opt);
        }

        yearSelect.addEventListener('change', () => {
            if (yearSelect.value && activeRange !== 'all') {
                setActiveRange('all');
            }
            applyFilter();
        });
        monthSelect.addEventListener('change', applyFilter);

        yearGroup.appendChild(yearSelect);
        yearGroup.appendChild(slash);
        yearGroup.appendChild(monthSelect);
        filterBox.appendChild(yearGroup);
    }

    const inputWrap = document.createElement('div');
    inputWrap.className = 'latest-filter-input-wrap';

    const input = document.createElement('input');
    input.type = 'text';
    input.id = 'standard-table-filter-input';
    input.className = 'latest-filter-input';
    input.placeholder = isMaker
        ? '車名・仕様・品番で絞り込み（例: bZ4X, FFT-229）'
        : 'モニター型番・品番で絞り込み（例: DSZT, NSCP, MS-152）';
    input.autocomplete = 'off';

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'result-filter-clear-btn';
    clearBtn.setAttribute('aria-label', 'キーワードをクリア');
    clearBtn.textContent = '×';
    clearBtn.style.display = 'none';

    input.addEventListener('input', applyFilter);
    clearBtn.addEventListener('click', () => {
        input.value = '';
        applyFilter();
        input.focus();
    });

    inputWrap.appendChild(input);
    inputWrap.appendChild(clearBtn);
    filterBox.appendChild(inputWrap);

    resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'result-filter-reset-btn';
    resetBtn.textContent = '絞り込み解除';
    resetBtn.style.display = 'none';
    resetBtn.addEventListener('click', () => {
        setActiveRange('all');
        if (yearSelect) yearSelect.value = '';
        if (monthSelect) {
            monthSelect.value = '';
            monthSelect.disabled = true;
        }
        input.value = '';
        applyFilter();
    });
    filterBox.appendChild(resetBtn);

    bar.appendChild(filterBox);
    resultEl.insertBefore(bar, tableContainer);
    applyFilter();
}

export async function handleSearchResults(params, headerData, pdfPath) {
    clearLatestQuickFilter();
    const tableContainer = document.getElementById('results-table-container');
    const exportPdfButton = document.getElementById('export-pdf-button');
    const messageContainer = document.getElementById('message-container');
    const pdfLinkContainer = document.getElementById('pdf-link-container');

    if (messageContainer) {
        messageContainer.textContent = '適合品番を検索中...';
        messageContainer.style.display = 'block';
    }
    if (tableContainer) {
        tableContainer.style.display = 'none';
        exportPdfButton.style.display = 'none';
        exportPdfButton.disabled = true;
    }

    updatePdfLink(pdfLinkContainer, pdfPath);
    allSearchResultsCache = [];
    currentHeaderData = headerData;

    try {
        await loadProductUrlMap();
        const apiParams = { ...params };
        const productName = apiParams.productName || '';
        delete apiParams.productName;

        const [rawPartsData, noteMap] = await Promise.all([
            getCompatibilityData(MATCH_API_URL, apiParams),
            initializeAndGetMapNotes()
        ]);
        const partsData = Array.isArray(rawPartsData) ? rawPartsData.map(item => ({
            ...item,
            _is_current: params.option === 'maker'
                ? (!item.end_date || String(item.end_date).trim() === '')
                : false,
            _dealer_year: params.option === 'dealer' ? extractDealerYearNum(item.year) : undefined
        })) : [];
        allSearchResultsCache = partsData;

        if (partsData.length > 0) {
            if (messageContainer) messageContainer.style.display = 'none';

            const uniqueMakers = [...new Set(partsData.map(it => it.maker).filter(Boolean))];
            const effectiveMaker = params.maker || (uniqueMakers.length === 1 ? uniqueMakers[0] : '');
            const noteSet = noteMap[params.product] || {};

            generateCompactLatestTable(partsData, headerData, params.product, effectiveMaker, params.option, noteSet);

            renderStandardQuickFilterBar({
                productKey: params.product,
                productName,
                maker: effectiveMaker,
                model: params.model,
                year: params.year,
                option: params.option,
                directInput: params.directInput,
                headerData,
                totalCount: partsData.length,
                items: partsData
            });

            if (tableContainer) {
                tableContainer.style.display = 'block';
                exportPdfButton.style.display = 'block';
                exportPdfButton.disabled = false;
            }
        } else {
            const noResultMessage = 'お探しの条件に適合する品番は見つかりませんでした。';
            if (messageContainer) {
                messageContainer.textContent = noResultMessage;
                messageContainer.style.display = 'block';
            }
            if (tableContainer) {
                tableContainer.style.display = 'none';
                exportPdfButton.style.display = 'none';
                exportPdfButton.disabled = true;
            }
            displayNotes([], null);
            if (pdfLinkContainer && pdfPath) {
                const pdfLink = pdfLinkContainer.querySelector('.pdf-link');
                if (pdfLink) {
                    pdfLink.textContent = '適合品番は見つかりませんでした。一部車種マイナーチェンジの判別方法、およびPDF適合表も併せてご確認ください。';
                }
            }
        }
    } catch (error) {
        const errorMessage = `検索中にエラーが発生しました: ${error.message}`;
        if (messageContainer) {
            messageContainer.textContent = errorMessage;
            messageContainer.style.display = 'block';
        }
        if (tableContainer) {
            tableContainer.style.display = 'none';
            exportPdfButton.style.display = 'none';
            exportPdfButton.disabled = true;
        }
        if (pdfLinkContainer && pdfPath) {
            const pdfLink = pdfLinkContainer.querySelector('.pdf-link');
            if (pdfLink) {
                pdfLink.textContent = '適合品番は見つかりませんでした。詳しくはPDFをご参照ください。';
            }
        }
    } finally {
        scrollToResultArea();
    }
}

function updatePdfLink(container, path) {
    if (!container) return;

    if (path) {
        const pdfLink = document.createElement('a');
        pdfLink.href = path;
        pdfLink.target = '_blank';
        pdfLink.style.borderBottom = '1px solid #337ab7';
        pdfLink.classList.add('pdf-link');
        pdfLink.textContent = '一部車種マイナーチェンジの判別方法、およびPDF適合表はこちら';

        container.innerHTML = '';
        container.appendChild(pdfLink);
        container.style.display = 'block';
    } else {
        container.style.display = 'none';
    }
}

function customSort(a, b) {
    const safeString = (value) => (value || '').toString();

    if (safeString(a.car_model) < safeString(b.car_model)) return -1;
    if (safeString(a.car_model) > safeString(b.car_model)) return 1;

    if (safeString(a.print_date) < safeString(b.print_date)) return -1;
    if (safeString(a.print_date) > safeString(b.print_date)) return 1;

    if (safeString(a.year) < safeString(b.year)) return -1;
    if (safeString(a.year) > safeString(b.year)) return 1;

    if (safeString(a.model_number) < safeString(b.model_number)) return -1;
    if (safeString(a.model_number) > safeString(b.model_number)) return 1;

    if (safeString(a.monitor_number) < safeString(b.monitor_number)) return -1;
    if (safeString(a.monitor_number) > safeString(b.monitor_number)) return 1;

    return 0;
}

function resolveRelativeUrl(url) {
    if (!url) return '';
    const trimmed = url.trim();
    if (trimmed.startsWith('/html/')) {
        return '../../' + trimmed.substring(1);
    }
    if (trimmed.startsWith('/pdf/')) {
        return '../../' + trimmed.substring(1);
    }
    return trimmed;
}

function buildLinkTag(text, linkInfo) {
    if (linkInfo.url) {
        const href = resolveRelativeUrl(linkInfo.url);
        return `<a href="${href}" target="_blank" rel="noopener noreferrer" class="product-part-link"><b>${text}</b></a>`;
    }
    if (linkInfo.mainPageUrl) {
        const href = resolveRelativeUrl(linkInfo.mainPageUrl);
        return `<a href="${href}" target="_blank" rel="noopener noreferrer" class="product-part-link"><b>${text}</b></a>`;
    }
    if (linkInfo.manualUrl) {
        const href = resolveRelativeUrl(linkInfo.manualUrl);
        return `<a href="${href}" target="_blank" rel="noopener noreferrer" class="product-part-manual-link"><b>${text}</b></a>`;
    }
    return `<b>${text}</b>`;
}

function cleanString(str) {
    if (!str) return '';
    return String(str).replace(/^[\s\u3000]+|[\s\u3000]+$/g, '');
}

export function renderPartNumberWithLinks(rawValue) {
    if (!rawValue || rawValue === '-' || rawValue === '←') {
        return rawValue || '';
    }

    const str = String(rawValue).replace(/\\r\\n|\\n|\r?\n/g, '<br>');

    // 1. 完全一致判定
    const trimmedStr = cleanString(str);
    const exactInfo = getProductLinkInfo(trimmedStr);
    if (exactInfo) {
        return buildLinkTag(trimmedStr, exactInfo);
    }

    // 2. 半角・全角スペース、スラッシュ、改行、カンマ、<br>タグ等で複数品番が並んでいる場合の個別判定
    const tokens = str.split(/([\s\u3000\/,]+|<br\s*\/?>)/gi);
    return tokens.map(token => {
        if (!token) return '';
        if (/^<br\s*\/?>$/i.test(token) || /^[\s\u3000\/,]+$/.test(token)) {
            return token;
        }

        const trimmed = cleanString(token);
        const info = getProductLinkInfo(trimmed);
        if (info) {
            return buildLinkTag(trimmed, info);
        }
        return token;
    }).join('');
}

export function createPriceCellHtml(item, column) {
    const trimmedVal = String(item[column.key] || '').trim();
    if (!trimmedVal || trimmedVal === '-' || trimmedVal === '←') {
        return trimmedVal || '-';
    }
    const value = item[column.key] || '';
    const valueHtml = renderPartNumberWithLinks(value);

    const priceExclTax = column.priceKeys?.excl ?
        `<span style="font-size: 0.9em;">税別: ${formatPriceText(item[column.priceKeys.excl])}</span>` : '';
    const priceInclTax = column.priceKeys?.incl ?
        `<span style="font-size: 0.9em;">税込: ${formatPriceText(item[column.priceKeys.incl])}</span>` : '';
    const navCtrl = column.option?.nav ?
        `<br><span style="font-size: 0.9em;">ナビ操作: ${(item[column.option.nav] || '-').replace('\\', '￥')}</span>` : '';
    const vehiclePos = column.option?.vehicle_pos ?
        `<br><span style="font-size: 0.9em;">自車位置: ${(item[column.option.vehicle_pos] || '-').replace('\\', '￥')}</span>` : '';
    const exclInput = column.option?.excl_input ?
        `<br><span style="font-size: 0.9em;">外部入力: ${(item[column.option.excl_input] || '-').replace('\\', '￥')}</span>` : '';
    const tv = column.option?.tv ?
        `<br><span style="font-size: 0.9em;">デジタルテレビ: ${(item[column.option.tv] || '-').replace('\\', '￥')}</span>` : '';
    const cd = column.option?.cd ?
        `<br><span style="font-size: 0.9em;">CD再生: ${(item[column.option.cd] || '-').replace('\\', '￥')}</span>` : '';
    const dvd = column.option?.dvd ?
        `<br><span style="font-size: 0.9em;">DVD視聴: ${(item[column.option.dvd] || '-').replace('\\', '￥')}</span>` : '';
    const rearDisplay = column.option?.rear ?
        `<br><span style="font-size: 0.9em;">リアモニター表示: ${(item[column.option.rear] || '-').replace('\\', '￥')}</span>` : '';

    return `${valueHtml}<br>${priceExclTax}<br>${priceInclTax}${navCtrl}${vehiclePos}${exclInput}${tv}${cd}${dvd}${rearDisplay}`;
}

export function createNotesCellHtml(item) {
    const notesString = item['notes'];
    if (!notesString) {
        return '';
    }

    const rawParts = notesString.replace(/[{}]/g, '').split(',').filter(p => p.trim() !== '');
    const processedParts = rawParts.map(part => {
        const partsInt = parseInt(part.trim(), 10);
        if (!isNaN(partsInt) && partsInt >= 900 && partsInt < 1000) {
            return `S${partsInt - 900}`;
        }
        return part.trim();
    });

    return processedParts.map(str => `※${str}`).join('<br>');
}

function generateTable(data, headerData, productName, makerOverride = null) {
    const selectedMaker = makerOverride || document.getElementById('maker-select')?.value;
    const tableContainer = document.getElementById('results-table-container');
    if (tableContainer) {
        tableContainer.classList.remove('reverse-mode', 'latest-compact-mode');
    }

    const reverseWrapper = document.getElementById('reverse-results-wrapper');
    if (reverseWrapper) {
        reverseWrapper.remove();
    }

    let table = document.querySelector('.result-table');
    if (!table && tableContainer) {
        tableContainer.innerHTML = '<table class="result-table"><thead></thead><tbody></tbody></table>';
        table = document.querySelector('.result-table');
    }
    if (!table) return;
    table.style.display = '';
    table.classList.remove('latest-compact-table');

    let thead = table.querySelector('thead');
    let tbody = table.querySelector('tbody');
    if (!thead || !tbody) {
        table.innerHTML = '<thead></thead><tbody></tbody>';
        thead = table.querySelector('thead');
        tbody = table.querySelector('tbody');
    }


    thead.innerHTML = '';
    tbody.innerHTML = '';

    const mainHeaderRow = document.createElement('tr');
    const emptyTh = document.createElement('th');
    emptyTh.textContent = '';
    mainHeaderRow.appendChild(emptyTh);

    headerData.forEach(header => {
        const th = document.createElement('th');
        th.textContent = header.label;
        th.setAttribute('colspan', header.subHeaders.length);
        mainHeaderRow.appendChild(th);
    });
    thead.appendChild(mainHeaderRow);

    const subHeaderRow = document.createElement('tr');
    const checkboxTh = document.createElement('th');
    checkboxTh.textContent = '保存';
    checkboxTh.width = '10px';
    subHeaderRow.appendChild(checkboxTh);

    headerData.forEach(header => {
        header.subHeaders.forEach(subHeader => {
            const th = document.createElement('th');
            if (subHeader.label === 'nav_col_2') {
                if (selectedMaker === MAKER_HONDA) {
                    th.textContent = 'LEDスイッチ切替タイプ_2';
                } else {
                    th.textContent = 'サービスホールスイッチ切替タイプ';
                }
            } else {
                th.textContent = subHeader.label;
            }
            th.width = '80px';
            subHeaderRow.appendChild(th);
        });
    });
    thead.appendChild(subHeaderRow);

    const sortedData = data;
    const allColumns = headerData.flatMap(header => header.subHeaders);

    sortedData.forEach(item => {
        const row = document.createElement('tr');
        row.dataset.startDate = item.start_date || '';
        row.dataset.endDate = item.end_date || '';

        const checkTd = document.createElement('td');
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.className = 'save-checkbox';
        const rowId = getRowUniqueId(item);
        checkbox.id = `checkbox-${rowId.replace(/[^a-zA-Z0-9-]/g, '_')}`;
        checkbox.dataset.rowId = rowId;
        checkbox.dataset.productName = productName;

        const savedData = getSavedItemsMap();
        checkbox.checked = !!(savedData[productName] && savedData[productName].items[rowId]);

        checkbox.addEventListener('change', handleCheckboxChange);
        checkTd.appendChild(checkbox);
        row.appendChild(checkTd);

        allColumns.forEach(col => {
            const td = document.createElement('td');
            if (col.priceKeys) {
                td.innerHTML = createPriceCellHtml(item, col);
            } else if (col.key === 'notes') {
                td.innerHTML = createNotesCellHtml(item);
            } else {
                td.innerHTML = formatCellText(item[col.key] || '');
            }
            row.appendChild(td);
        });
        tbody.appendChild(row);
    });
}

/**
 * 注意事項テキスト内のURLをリンク（<a>タグ）に変換し、改行を<br>に変換する
 * 既存のHTMLタグ（特に<a>タグ）は破壊せずに保持する
 */
export function formatNoteTextWithLinks(text) {
    if (!text) return '';
    const str = String(text);

    const tokenRegex = /(<a\b[^>]*>[\s\S]*?<\/a>|<[^>]+>|https?:\/\/[a-zA-Z0-9\-._~:/?#\[\]@!$&'()*+,;=%]+)/gi;

    const linked = str.replace(tokenRegex, (match) => {
        if (match.startsWith('<')) {
            return match;
        }

        let url = match;
        let trailing = '';

        // URL末尾の句読点や対応しない閉じ括弧を除外
        while (url.length > 0) {
            const lastChar = url.slice(-1);
            if (/[.,;:!?'"]/.test(lastChar)) {
                trailing = lastChar + trailing;
                url = url.slice(0, -1);
            } else if (lastChar === ')' && (url.match(/\(/g) || []).length < (url.match(/\)/g) || []).length) {
                trailing = lastChar + trailing;
                url = url.slice(0, -1);
            } else if (lastChar === ']' && (url.match(/\[/g) || []).length < (url.match(/\]/g) || []).length) {
                trailing = lastChar + trailing;
                url = url.slice(0, -1);
            } else {
                break;
            }
        }

        if (!url || !/^https?:\/\/.+/.test(url)) {
            return match;
        }

        const safeHref = url.replace(/"/g, '&quot;');
        return `<a href="${safeHref}" target="_blank" rel="noopener noreferrer" class="note-link">${url}</a>${trailing}`;
    });

    return linked.replace(/\r?\n/g, '<br>');
}

async function displayNotes(data, productName) {
    const notesContainer = document.getElementById('notes-list-container');
    if (!notesContainer) return;

    const noteMap = await initializeAndGetMapNotes();
    const noteSet = noteMap[productName] || {};

    const uniqueNotes = new Set();
    data.forEach(item => {
        if (item && item['notes']) {
            const notesString = item['notes'];
            const numbers = notesString.replace(/[{}]/g, '').split(',').filter(n => n.trim() !== '');
            numbers.forEach(num => uniqueNotes.add(num.trim()));
        }
    });

    const sortedNotes = Array.from(uniqueNotes).sort((a, b) => {
        const numA = parseInt(a, 10);
        const numB = parseInt(b, 10);
        if (isNaN(numA) || isNaN(numB)) {
            return a.localeCompare(b);
        }
        return numA - numB;
    });

    const noteItems = [];
    if (noteSet.common?.length > 0) {
        noteSet.common.forEach(text => {
            noteItems.push(`<li><span class="note-number">※共通</span><span class="note-text">：${formatNoteTextWithLinks(text)}</span></li>`);
        });
    }

    if (sortedNotes.length > 0) {
        sortedNotes.forEach(numStr => {
            const num = parseInt(numStr, 10);
            let noteLabel = numStr;
            if (!isNaN(num) && num >= 900 && num < 1000) {
                noteLabel = `S${num - 900}`;
            }
            const noteText = noteSet[numStr];
            if (noteText) {
                noteItems.push(`<li><span class="note-number">※${noteLabel}</span><span class="note-text">：${formatNoteTextWithLinks(noteText)}</span></li>`);
            }
        });
    }

    let notesHtml = '';
    if (noteItems.length > 0) {
        notesHtml = `<h3>注意事項</h3><ul class="compatibility-notes">${noteItems.join('')}</ul>`;
    }

    notesContainer.innerHTML = notesHtml;
    notesContainer.style.display = noteItems.length > 0 ? 'block' : 'none';
}

const REVERSE_MATCH_API_URL = '../../api/web_page/get_reverse_compatibility.php';

export async function handleReverseSearchResults(partNumber) {
    clearLatestQuickFilter();
    const tableContainer = document.getElementById('results-table-container');
    const exportPdfButton = document.getElementById('export-pdf-button');
    const messageContainer = document.getElementById('message-container');
    const notesContainer = document.getElementById('notes-list-container');

    if (messageContainer) {
        messageContainer.textContent = '製品品番の適合情報を検索中...';
        messageContainer.style.display = 'block';
    }

    // 既存の標準テーブル非表示＆逆引き結果要素の完全クリア
    const standardTable = document.querySelector('.result-table');
    if (standardTable) {
        standardTable.style.display = 'none';
    }

    const oldWrappers = document.querySelectorAll('#reverse-results-wrapper');
    oldWrappers.forEach(el => el.remove());

    if (exportPdfButton) {
        exportPdfButton.style.display = 'none';
        exportPdfButton.disabled = true;
    }
    if (notesContainer) {
        notesContainer.style.display = 'none';
        notesContainer.innerHTML = '';
    }

    try {
        await loadProductUrlMap();
        const response = await getCompatibilityData(REVERSE_MATCH_API_URL, { part_number: partNumber });

        if (!response || !response.results || response.results.length === 0) {
            if (tableContainer) tableContainer.classList.remove('reverse-mode');
            if (messageContainer) {
                messageContainer.textContent = `「${partNumber}」に該当する製品・適合車種は見つかりませんでした。`;
                messageContainer.style.display = 'block';
            }
            return;
        }

        if (messageContainer) messageContainer.style.display = 'none';

        // 念のため再度既存要素のクリアを実行
        document.querySelectorAll('#reverse-results-wrapper').forEach(el => el.remove());

        const wrapper = document.createElement('div');
        wrapper.id = 'reverse-results-wrapper';
        wrapper.className = 'reverse-result-container';

        if (response.truncated) {
            const examplePart = partNumber.endsWith('-') ? `${partNumber}01` : `${partNumber}-01`;
            const warningBanner = document.createElement('div');
            warningBanner.className = 'truncated-warning-banner';
            warningBanner.textContent = `※ 該当件数が100件を超えたため、上位100件のみ表示しています。より詳しい型番（例: ${examplePart}）で検索してください。`;
            wrapper.appendChild(warningBanner);
        }

        // フロントエンド側でのカテゴリ重複合算・完全一意化
        const groupMap = new Map();
        response.results.forEach(group => {
            if (!groupMap.has(group.category)) {
                groupMap.set(group.category, {
                    category: group.category,
                    has_car_model: group.has_car_model,
                    items: []
                });
            }
            const existingGroup = groupMap.get(group.category);
            group.items.forEach(item => {
                const normCar = cleanCarDisplayName(item.car_model || '');
                const uniqueKey = `${item.maker || ''}|${normCar}|${item.model_number || ''}|${item.monitor_number || ''}`;
                const matchedItem = existingGroup.items.find(existing =>
                    `${existing.maker || ''}|${cleanCarDisplayName(existing.car_model || '')}|${existing.model_number || ''}|${existing.monitor_number || ''}` === uniqueKey
                );

                if (matchedItem) {
                    // 同一車種の場合は適合品番を統合
                    if (item.matched_part_number && matchedItem.matched_part_number !== item.matched_part_number) {
                        const parts = (matchedItem.matched_part_number + ', ' + item.matched_part_number).split(',').map(s => s.trim()).filter(Boolean);
                        matchedItem.matched_part_number = Array.from(new Set(parts)).join(', ');
                    }
                } else {
                    existingGroup.items.push({ ...item });
                }
            });
        });

        let totalUniqueCount = 0;

        groupMap.forEach(group => {
            if (group.items.length === 0) return;
            totalUniqueCount += group.items.length;

            const groupDiv = document.createElement('div');
            groupDiv.className = 'reverse-result-group';

            const titleHeader = document.createElement('div');
            titleHeader.className = 'reverse-result-category-title';
            titleHeader.innerHTML = `
                <span>${formatCellText(group.category)}</span>
                <span class="reverse-result-count-badge" data-group-total="${group.items.length}">適合 ${group.items.length} 件</span>
            `;
            groupDiv.appendChild(titleHeader);

            const table = document.createElement('table');
            table.className = 'compatibility-table';

            let theadHtml = '';
            if (group.has_car_model) {
                theadHtml = `
                    <thead>
                        <tr>
                            <th class="rev-col-maker">メーカー</th>
                            <th class="rev-col-car">車種</th>
                            <th class="rev-col-model">型式</th>
                            <th class="rev-col-date">年式</th>
                            <th class="rev-col-part">適合品番</th>
                        </tr>
                    </thead>
                `;
            } else {
                theadHtml = `
                    <thead>
                        <tr>
                            <th class="rev-col-maker">メーカー</th>
                            <th class="rev-col-car">モニター型番</th>
                            <th class="rev-col-date">モデル年</th>
                            <th class="rev-col-part">適合品番</th>
                        </tr>
                    </thead>
                `;
            }
            table.innerHTML = theadHtml;

            const tbody = document.createElement('tbody');
            group.items.forEach((item, idx) => {
                const tr = document.createElement('tr');
                tr.className = idx % 2 === 1 ? 'is-zebra' : '';
                const rawPartNo = item.matched_part_number || item.main_unit_part_number || item.part_number || item.switch_part_number || '-';
                const partNoHtml = renderPartNumberWithLinks(rawPartNo);

                if (group.has_car_model) {
                    let dateText = item.print_date || '';
                    if (!dateText) {
                        const startDate = item.start_date ? item.start_date.substring(0, 7) : '';
                        const endDate = item.end_date ? item.end_date.substring(0, 7) : '現在';
                        dateText = startDate ? `${startDate} ～ ${endDate}` : '全共通';
                    }

                    const isCurrent = Boolean(item.start_date) && (!item.end_date || String(item.end_date).trim() === '');
                    const badgeHtml = isCurrent ? '<span class="latest-gen-badge is-current">現行</span>' : '';

                    tr.innerHTML = `
                        <td class="rev-col-maker">${formatCellText(item.maker || '-')}</td>
                        <td class="rev-col-car"><div class="compact-car-cell"><span class="compact-car-name">${formatCellText(item.car_model || '-')}</span>${badgeHtml}</div></td>
                        <td class="rev-col-model">${formatCellText(item.model_number || '-')}</td>
                        <td class="rev-col-date">${formatCellText(dateText)}</td>
                        <td class="rev-col-part">${partNoHtml}</td>
                    `;
                    tr.dataset.searchText = normalizeFilterText([item.maker, item.car_model, item.model_number, dateText, rawPartNo, group.category].join(' '));
                } else {
                    const yearText = item.year ? `${item.year}${String(item.year).includes('年') ? '' : '年'}` : '-';
                    tr.innerHTML = `
                        <td class="rev-col-maker">${formatCellText(item.maker || '-')}</td>
                        <td class="rev-col-car"><span class="compact-car-name">${formatCellText(item.monitor_number || '-')}</span></td>
                        <td class="rev-col-date">${formatCellText(yearText)}</td>
                        <td class="rev-col-part">${partNoHtml}</td>
                    `;
                    tr.dataset.searchText = normalizeFilterText([item.maker, item.monitor_number, yearText, rawPartNo, group.category].join(' '));
                }
                tbody.appendChild(tr);
            });

            table.appendChild(tbody);

            const tableWrapper = document.createElement('div');
            tableWrapper.className = 'reverse-table-wrapper';
            tableWrapper.appendChild(table);

            groupDiv.appendChild(tableWrapper);
            wrapper.appendChild(groupDiv);
        });

        // 統一デザインのサマリー＋リアルタイム絞り込みバーを結果枠の上に配置
        const resultEl = document.getElementById('result');
        if (resultEl && tableContainer) {
            const bar = document.createElement('div');
            bar.id = 'latest-quick-filter-bar';
            bar.className = 'latest-quick-filter-bar';

            const summary = document.createElement('div');
            summary.className = 'latest-quick-summary';
            summary.innerHTML = `<span class="latest-summary-title"></span><span class="latest-summary-meta"></span>`;
            summary.querySelector('.latest-summary-title').textContent = `「${response.query || partNumber}」の逆引き検索結果`;
            const countSpan = summary.querySelector('.latest-summary-meta');
            countSpan.textContent = `全 ${totalUniqueCount} 件`;
            bar.appendChild(summary);

            const filterBox = document.createElement('div');
            filterBox.className = 'result-filter-box';

            const label = document.createElement('label');
            label.className = 'result-filter-label';
            label.setAttribute('for', 'reverse-table-filter-input');
            label.innerHTML = `<svg class="result-filter-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg><span>結果内絞り込み</span>`;
            filterBox.appendChild(label);

            const inputWrap = document.createElement('div');
            inputWrap.className = 'latest-filter-input-wrap';

            const input = document.createElement('input');
            input.type = 'text';
            input.id = 'reverse-table-filter-input';
            input.className = 'latest-filter-input';
            input.placeholder = 'メーカー・車種・型式・品番で絞り込み...';
            input.autocomplete = 'off';

            const clearBtn = document.createElement('button');
            clearBtn.type = 'button';
            clearBtn.className = 'result-filter-clear-btn';
            clearBtn.setAttribute('aria-label', 'キーワードをクリア');
            clearBtn.textContent = '×';
            clearBtn.style.display = 'none';

            const applyReverseFilter = () => {
                const keywords = normalizeFilterText(input.value).split(/\s+/).filter(Boolean);
                clearBtn.style.display = input.value ? 'flex' : 'none';
                let visibleAll = 0;

                wrapper.querySelectorAll('.reverse-result-group').forEach(gDiv => {
                    const rows = gDiv.querySelectorAll('tbody tr');
                    let gVisible = 0;
                    rows.forEach(tr => {
                        const ok = keywords.length === 0 || keywords.every(kw => (tr.dataset.searchText || '').includes(kw));
                        tr.style.display = ok ? '' : 'none';
                        tr.classList.toggle('is-zebra', ok && (gVisible % 2 === 1));
                        if (ok) {
                            gVisible++;
                            visibleAll++;
                        }
                    });
                    gDiv.style.display = gVisible > 0 ? '' : 'none';
                    const badge = gDiv.querySelector('.reverse-result-count-badge');
                    if (badge) {
                        const gTotal = badge.dataset.groupTotal || rows.length;
                        badge.textContent = keywords.length > 0 ? `${gVisible} / ${gTotal} 件` : `適合 ${gTotal} 件`;
                    }
                });

                countSpan.textContent = keywords.length > 0
                    ? `${visibleAll} / ${totalUniqueCount} 件を表示中`
                    : `全 ${totalUniqueCount} 件`;
            };

            input.addEventListener('input', applyReverseFilter);
            clearBtn.addEventListener('click', () => {
                input.value = '';
                applyReverseFilter();
                input.focus();
            });

            inputWrap.appendChild(input);
            inputWrap.appendChild(clearBtn);
            filterBox.appendChild(inputWrap);
            bar.appendChild(filterBox);

            resultEl.insertBefore(bar, tableContainer);
        }

        if (tableContainer) {
            tableContainer.classList.add('reverse-mode');
            tableContainer.appendChild(wrapper);
            tableContainer.style.display = 'block';
        }
        scrollToResultArea();

    } catch (error) {
        console.error('逆引き検索エラー:', error);
        if (tableContainer) tableContainer.classList.remove('reverse-mode');
        if (messageContainer) {
            messageContainer.textContent = '逆引き検索中にエラーが発生しました。';
            messageContainer.style.display = 'block';
        }
    } finally {
        scrollToResultArea();
    }
}


