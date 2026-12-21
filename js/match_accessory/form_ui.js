import { initializeAndGetCarModel, initializeAndGetMonitorNumber } from './match.js';
import { PRODUCTS_DATA, BASIC_YEARS } from './data_mapper.js?v=20261207';

const FIXED_MAKER_ONLY_PRODUCTS = [
    'リアモニター出力ユニット',
    'カメラセレクター',
    'ステアリングスイッチコントローラー',
    'DVD/CDプレイヤー'
];

function populateOptions(selectElement, options, emptyOptionText) {
    if (!selectElement) {
        return;
    }
    selectElement.innerHTML = `<option value="">${emptyOptionText}</option>`;
    options.forEach(option => {
        const opt = document.createElement('option');
        if (typeof option === 'object' && option !== null) {
            opt.value = option.value;
            opt.textContent = option.text;
        } else {
            opt.value = option;
            opt.textContent = option;
        }
        selectElement.appendChild(opt);
    });
}

function normalizeSearchText(str) {
    return String(str || '')
        .replace(/[！-～]/g, s => String.fromCharCode(s.charCodeAt(0) - 0xFEE0))
        .replace(/[\u3041-\u3096]/g, ch => String.fromCharCode(ch.charCodeAt(0) + 0x60))
        .replace(/[\s　ー‐‑‒–—―−-]/g, '')
        .toLowerCase();
}

function stepLabelHtml(stepNum, text, optionalBadge = false) {
    const badge = optionalBadge ? ' <span class="optional-label-badge">任意</span>' : '';
    return `<span class="step-badge">${stepNum}</span>${text}${badge}`;
}

/**
 * 2択などのセグメントボタン群を生成
 */
function createSegmentButtonGroup({ stepNum, labelText, fieldName, options, selectedValue }) {
    const group = document.createElement('div');
    group.className = 'form-group';
    const buttonsHtml = options.map(opt => {
        const isActive = selectedValue === opt.value;
        return `<button type="button" class="segment-btn ${isActive ? 'active' : ''}" data-segment-field="${fieldName}" data-value="${opt.value}" aria-pressed="${isActive}">${opt.label}</button>`;
    }).join('');
    group.innerHTML = `
        <label>${stepLabelHtml(stepNum, labelText)}</label>
        <div class="segment-btn-group" role="group" aria-label="${labelText}">
            ${buttonsHtml}
        </div>
    `;
    return group;
}

/**
 * メーカー選択用のワンクリックチップ群を生成
 */
function createMakerChipGroup({ stepNum, fieldName, hiddenInputId, makers, selectedMaker, isDealer = false }) {
    const group = document.createElement('div');
    group.className = 'form-group';
    const chipsHtml = makers.map(maker => {
        const isActive = selectedMaker === maker;
        return `<button type="button" class="maker-chip-btn ${isActive ? 'active' : ''}" data-maker-field="${fieldName}" data-value="${maker}" aria-pressed="${isActive}">${maker}</button>`;
    }).join('');
    const guideHtml = isDealer
        ? '<strong>メーカー選択後、そのまま検索すると最新モデル一覧の適合が表示されます。</strong>'
        : '<strong>メーカー選択後、そのまま検索すると現行車種一覧の適合が表示されます。</strong>';
    group.innerHTML = `
        <label>${stepLabelHtml(stepNum, 'メーカー')}</label>
        <input type="hidden" id="${hiddenInputId}" value="${selectedMaker || ''}">
        <div class="maker-chip-group" role="group" aria-label="メーカー選択">
            ${chipsHtml}
        </div>
        <div class="maker-guide-note">
            <span class="maker-guide-badge">POINT</span>
            <span class="maker-guide-text">${guideHtml}</span>
        </div>
    `;
    return group;
}

/**
 * 検索付きコンボボックス（車種選択用）を生成
 */
function createSearchableCombobox({ stepNum, labelText, optionalBadge = false, inputId, fieldName, options, selectedValue, placeholder, allowEmptyLabel = null }) {
    const group = document.createElement('div');
    group.className = 'form-group';

    const label = document.createElement('label');
    label.setAttribute('for', inputId);
    label.innerHTML = stepLabelHtml(stepNum, labelText, optionalBadge);
    group.appendChild(label);

    const wrapper = document.createElement('div');
    wrapper.className = 'searchable-combobox';
    wrapper.dataset.comboboxField = fieldName;
    wrapper._selectedValue = selectedValue || '';

    wrapper.innerHTML = `
        <div class="combobox-input-wrap">
            <input type="text" id="${inputId}" class="form-input combobox-input" placeholder="${placeholder}" value="${selectedValue || ''}" autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false">
            <button type="button" class="combobox-clear-btn" aria-label="選択をクリア" title="クリア" style="display: ${selectedValue ? 'flex' : 'none'};">×</button>
            <button type="button" class="combobox-toggle-btn" aria-label="候補一覧を開く" title="一覧を開く">▾</button>
        </div>
        <ul class="combobox-dropdown" role="listbox" style="display: none;"></ul>
    `;

    const input = wrapper.querySelector('.combobox-input');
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

    const selectValue = (val) => {
        wrapper._selectedValue = val;
        input.value = val;
        clearBtn.style.display = val ? 'flex' : 'none';
        closeDropdown(false);
        wrapper.dispatchEvent(new CustomEvent('combobox-select', {
            bubbles: true,
            detail: { field: fieldName, value: val || null }
        }));
    };

    const renderList = (queryText = '') => {
        const normQuery = normalizeSearchText(queryText);
        dropdown.innerHTML = '';
        currentFiltered = [];
        activeIndex = -1;

        if (allowEmptyLabel && normQuery === '') {
            currentFiltered.push({ value: '', label: allowEmptyLabel, isEmptyOption: true });
        }

        options.forEach(opt => {
            if (!normQuery || normalizeSearchText(opt).includes(normQuery)) {
                currentFiltered.push({ value: opt, label: opt, isEmptyOption: false });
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
        if (selectedEl) {
            selectedEl.scrollIntoView({ block: 'nearest' });
        }
    };

    const updateHighlight = () => {
        const items = dropdown.querySelectorAll('.combobox-option');
        items.forEach((el, idx) => {
            el.classList.toggle('is-active', idx === activeIndex);
            if (idx === activeIndex) {
                el.scrollIntoView({ block: 'nearest' });
            }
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
                const targetIdx = activeIndex >= 0 ? activeIndex : 0;
                selectValue(currentFiltered[targetIdx].value);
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

    group.appendChild(wrapper);
    return group;
}

function generateSpecificProductForm(fragment, productInfo, state, carModel, monitorList) {
    const {
        selectedOptionType = 'maker',
        selectedMaker,
        selectedModel,
        selectedYear,
        selectedInputType = 'select',
        selectedDirectInputText
    } = state;

    let step = 2;
    const isFixedOptionType = FIXED_MAKER_ONLY_PRODUCTS.includes(productInfo.name);
    const currentOptionType = isFixedOptionType ? 'maker' : (selectedOptionType || 'maker');

    if (!isFixedOptionType) {
        fragment.appendChild(createSegmentButtonGroup({
            stepNum: step++,
            labelText: 'オプションタイプ',
            fieldName: 'option-type',
            options: [
                { value: 'maker', label: '標準装備 / メーカーオプション' },
                { value: 'dealer', label: 'ディーラーオプション' }
            ],
            selectedValue: currentOptionType
        }));
    }

    const directInputLabelText = currentOptionType === 'dealer' ? 'モニター品番' : '車両型式';
    const currentInputType = selectedInputType || 'select';

    fragment.appendChild(createSegmentButtonGroup({
        stepNum: step++,
        labelText: '検索方法',
        fieldName: 'input-type',
        options: [
            { value: 'select', label: currentOptionType === 'dealer' ? 'メーカー・モデル年から選ぶ' : 'メーカー・車種から選ぶ' },
            { value: 'text', label: `${directInputLabelText}を直接入力` }
        ],
        selectedValue: currentInputType
    }));

    if (currentInputType === 'text') {
        const directInputGroup = document.createElement('div');
        directInputGroup.className = 'form-group';
        directInputGroup.innerHTML = `
            <label for="direct-input-text">${stepLabelHtml(step++, directInputLabelText)}</label>
            <input type="text" id="direct-input-text" class="form-input" placeholder="${directInputLabelText}を入力してください（部分一致）" value="${selectedDirectInputText || ''}">
        `;
        fragment.appendChild(directInputGroup);
        return;
    }

    const currentProcessType = productInfo.optionFlows[currentOptionType]?.processType;
    const makerOptions = currentOptionType === 'maker' ? Object.keys(carModel) : Object.keys(monitorList);

    fragment.appendChild(createMakerChipGroup({
        stepNum: step++,
        fieldName: 'maker',
        hiddenInputId: 'maker-select',
        makers: makerOptions,
        selectedMaker,
        isDealer: currentProcessType === 'dealer_process'
    }));

    if (selectedMaker && makerOptions.includes(selectedMaker)) {
        if (currentProcessType === 'maker_process') {
            const modelNames = carModel[selectedMaker] || [];
            fragment.appendChild(createSearchableCombobox({
                stepNum: step++,
                labelText: '車種',
                optionalBadge: true,
                inputId: 'model-combobox-input',
                fieldName: 'model',
                options: modelNames,
                selectedValue: selectedModel || '',
                placeholder: '未選択で現行車種一覧を検索（車名入力・選択で個別検索）',
                allowEmptyLabel: 'すべての車種（現行車種一覧）'
            }));
        } else if (currentProcessType === 'dealer_process') {
            const yearGroup = document.createElement('div');
            yearGroup.className = 'form-group';
            yearGroup.innerHTML = `
                <label for="year-select">${stepLabelHtml(step++, 'モニターモデル年', true)}</label>
                <select id="year-select" class="form-select"></select>
            `;

            const availableYears = monitorList[selectedMaker]
                ? [...new Set(monitorList[selectedMaker].map(item => String(item.year)))]
                : [];
            const processedYears = BASIC_YEARS
                .filter(year => availableYears.includes(year.match(/\d{4}/)?.[0] || year))
                .map(year => {
                    const yearMatch = year.match(/\d{4}/);
                    return { value: yearMatch ? yearMatch[0] : year, text: year };
                });

            const yearSelect = yearGroup.querySelector('#year-select');
            populateOptions(yearSelect, processedYears, '指定なし（最新モデル年を表示）');
            if (selectedYear) {
                yearSelect.value = selectedYear;
            }
            fragment.appendChild(yearGroup);
        }
    }
}

function getSearchButtonLabel(state, productInfo) {
    if (!productInfo) return '適合品番を検索';
    if ((state.selectedInputType || 'select') === 'text') return '適合品番を検索';

    const isFixedMakerOnly = FIXED_MAKER_ONLY_PRODUCTS.includes(productInfo.name);
    const effectiveOption = isFixedMakerOnly ? 'maker' : (state.selectedOptionType || 'maker');
    const processType = productInfo.optionFlows[effectiveOption]?.processType;

    if (state.selectedMaker) {
        if (processType === 'maker_process') {
            return state.selectedModel
                ? `${state.selectedModel}の適合を検索`
                : `${state.selectedMaker}の現行車種一覧を検索`;
        }
        if (processType === 'dealer_process') {
            return state.selectedYear
                ? `${state.selectedYear}年モデルの適合を検索`
                : `${state.selectedMaker}の最新モデル一覧を検索`;
        }
    }
    return '適合品番を検索';
}

let formRenderSeq = 0;

export async function renderForm(containerId, state) {
    const seq = ++formRenderSeq;
    const { searchMode = 'car', selectedProduct, reversePartNumber = '' } = state;
    const formContainer = document.getElementById(containerId);
    if (!formContainer) {
        return;
    }

    let carModel = null;
    let monitorList = null;
    if (searchMode === 'car' && selectedProduct) {
        [carModel, monitorList] = await Promise.all([
            initializeAndGetCarModel(),
            initializeAndGetMonitorNumber()
        ]);
        if (seq !== formRenderSeq) {
            return;
        }
    }

    const fragment = document.createDocumentFragment();

    const tabsContainer = document.createElement('div');
    tabsContainer.className = 'search-mode-tabs';
    tabsContainer.innerHTML = `
        <div class="search-mode-tab ${searchMode === 'car' ? 'active' : ''}" data-mode="car">製品・車種から探す</div>
        <div class="search-mode-tab ${searchMode === 'reverse' ? 'active' : ''}" data-mode="reverse">品番から逆引きする</div>
    `;
    fragment.appendChild(tabsContainer);

    if (searchMode === 'reverse') {
        const reverseGroup = document.createElement('div');
        reverseGroup.className = 'form-group';
        const isMinLength = reversePartNumber.trim().length >= 3;
        reverseGroup.innerHTML = `
            <label for="reverse-part-input">製品品番</label>
            <input type="text" id="reverse-part-input" class="form-input" placeholder="例: FFT-229, AV-C01, SWC-N008" value="${reversePartNumber}">
            <div class="reverse-search-note">
                ※ 3文字以上で入力してください。製品カテゴリを跨いで横断検索します。<br>
                <span class="note-warning-red">※ 本検索の対象は「フリーテレビング/テレナビング、マジコネ各種（バックカメラ・リアモニター・VTR/HDMI）、カメラセレクター、ステアリングスイッチコントローラー、DVD/CDプレイヤー」です。その他の製品（ドアミラーコントローラー、LED等）は <a href="./match_pdf.html" target="_blank" rel="noopener noreferrer" style="color:#00479d; font-weight:bold; text-decoration:underline;">製品適合表 (PDF)</a> にて直接ご確認ください。</span>
            </div>
        `;
        fragment.appendChild(reverseGroup);

        const searchButton = document.createElement('button');
        searchButton.type = 'button';
        searchButton.id = 'reverse-search-button';
        searchButton.className = 'btn-primary';
        searchButton.textContent = '対応車種を逆引き検索';
        searchButton.disabled = !isMinLength;
        fragment.appendChild(searchButton);
    } else {
        const productGroup = document.createElement('div');
        productGroup.className = 'form-group';
        productGroup.innerHTML = `
            <div class="form-field-missing-hint">
                ※リストに存在しない製品については、お手数おかけしますが <a href="./match_pdf.html" target="_blank" rel="noopener noreferrer">製品適合表 (PDF)</a> にてPDFを直接ご確認ください。
            </div>
            <label for="product-select">${stepLabelHtml(1, '製品名')}</label>
            <select id="product-select" class="form-select"></select>
        `;
        const productSelect = productGroup.querySelector('#product-select');
        const productNames = Object.values(PRODUCTS_DATA).map(p => p.name);
        populateOptions(productSelect, productNames, '製品を選択してください');
        if (selectedProduct) {
            productSelect.value = selectedProduct;
        }
        fragment.appendChild(productGroup);

        const productInfo = Object.values(PRODUCTS_DATA).find(p => p.name === selectedProduct);
        if (productInfo) {
            generateSpecificProductForm(fragment, productInfo, state, carModel, monitorList);
        }

        const searchButton = document.createElement('button');
        searchButton.type = 'button';
        searchButton.id = 'search-button';
        searchButton.className = 'btn-primary';
        searchButton.textContent = getSearchButtonLabel(state, productInfo);
        searchButton.disabled = !checkFieldsFilled(state, productInfo);
        fragment.appendChild(searchButton);
    }

    if (seq !== formRenderSeq) {
        return;
    }
    formContainer.replaceChildren(fragment);
}

export function checkFieldsFilled(state, productInfo) {
    if (!productInfo || !state.selectedProduct) return false;
    if ((state.selectedInputType || 'select') === 'text') {
        return !!(state.selectedDirectInputText && state.selectedDirectInputText.trim());
    }
    return !!state.selectedMaker;
}
