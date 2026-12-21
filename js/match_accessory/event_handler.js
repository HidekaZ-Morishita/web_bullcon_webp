import { renderForm, checkFieldsFilled } from './form_ui.js?v=20261221_32';
import { PRODUCTS_DATA } from './data_mapper.js?v=20261207';
import { handleSearchResults, handleReverseSearchResults, handleLatestSearchResults, clearLatestQuickFilter } from './result_renderer.js?v=20261221_33';
import { initializeAndGetCarModel, initializeAndGetMonitorNumber } from './match.js';

const FIXED_MAKER_ONLY_PRODUCTS = [
    'リアモニター出力ユニット',
    'カメラセレクター',
    'ステアリングスイッチコントローラー',
    'DVD/CDプレイヤー'
];

let formState = {
    searchMode: 'car',              // 'car' (製品・車種から探す) | 'reverse' (品番から逆引き)
    reversePartNumber: '',          // 逆引き検索用の入力品番
    selectedProduct: null,
    selectedOptionType: 'maker',    // デフォルト: 標準装備/メーカーオプション
    selectedInputType: 'select',    // 'select' (メーカー・車種から選ぶ) | 'text' (直接入力)
    selectedDirectInputText: null,  // 直接入力されたテキスト
    selectedMaker: null,
    selectedModel: null,            // 任意（指定時はDB側で該当車種のみ取得＆結果フィルタ自動入力）
    selectedYear: null              // DOP任意（指定時はDB側で該当年代のみ取得＆結果フィルタ自動入力）
};

function getEffectiveOption(state, productInfo) {
    if (productInfo && FIXED_MAKER_ONLY_PRODUCTS.includes(productInfo.name)) {
        return 'maker';
    }
    return state.selectedOptionType || 'maker';
}

/**
 * フォーム再描画＋検索ボタン活性化更新（検索はボタン押下時のみ実行）
 */
async function syncForm() {
    const productInfo = Object.values(PRODUCTS_DATA).find(p => p.name === formState.selectedProduct);
    if (formState.selectedMaker && productInfo) {
        const effectiveOption = getEffectiveOption(formState, productInfo);
        const validMakers = effectiveOption === 'dealer'
            ? Object.keys(await initializeAndGetMonitorNumber())
            : Object.keys(await initializeAndGetCarModel());
        if (!validMakers.includes(formState.selectedMaker)) {
            formState.selectedMaker = null;
            formState.selectedModel = null;
            formState.selectedYear = null;
        }
    }

    await renderForm('form-container', formState);

    const searchButton = document.getElementById('search-button');
    if (searchButton) {
        searchButton.disabled = !checkFieldsFilled(formState, productInfo);
    }
}

/**
 * 検索ボタン押下時の統一検索実行
 */
async function executeSearch(state, productInfo) {
    if (!productInfo) return;
    const effectiveOption = getEffectiveOption(state, productInfo);
    const optionFlow = productInfo.optionFlows[effectiveOption];
    if (!optionFlow) return;

    if ((state.selectedInputType || 'select') === 'text') {
        if (!state.selectedDirectInputText) return;
        await handleSearchResults(
            {
                product: productInfo.productKey,
                productName: productInfo.name,
                option: effectiveOption,
                directInput: state.selectedDirectInputText.trim()
            },
            optionFlow.header,
            null
        );
        return;
    }

    if (!state.selectedMaker) return;
    const pdfPath = optionFlow?.pdf_paths?.[state.selectedMaker] || null;

    await handleLatestSearchResults(
        {
            productKey: productInfo.productKey,
            productName: productInfo.name,
            option: effectiveOption,
            maker: state.selectedMaker,
            initialModel: effectiveOption === 'maker' ? (state.selectedModel || '') : '',
            initialYear: effectiveOption === 'dealer' ? (state.selectedYear || '') : ''
        },
        optionFlow.header,
        pdfPath
    );
}

/**
 * ドロップダウン変更処理（製品・DOPモデル年）
 */
async function handleFormChange(event) {
    const target = event.target;
    if (target.classList && target.classList.contains('combobox-input')) {
        return;
    }

    if (target.id === 'product-select') {
        resetResultArea();
        formState.selectedProduct = target.value || null;
        const productInfo = Object.values(PRODUCTS_DATA).find(p => p.name === formState.selectedProduct);
        if (productInfo && FIXED_MAKER_ONLY_PRODUCTS.includes(productInfo.name)) {
            formState.selectedOptionType = 'maker';
            formState.selectedInputType = 'select';
            formState.selectedYear = null;
        }
        await syncForm();
    } else if (target.id === 'year-select') {
        resetResultArea();
        formState.selectedYear = target.value || null;
        await syncForm();
    }
}

/**
 * アプリケーションのイベントリスナーを初期設定する
 */
export function setupEventListeners() {
    const formContainer = document.getElementById('form-container');
    if (!formContainer || formContainer.dataset.listenersBound === 'true') {
        return;
    }
    formContainer.dataset.listenersBound = 'true';

    formContainer.addEventListener('change', handleFormChange);

    // フォーム内車種コンボボックスからの確定イベント
    formContainer.addEventListener('combobox-select', async (event) => {
        const { field, value } = event.detail || {};
        if (field === 'model') {
            resetResultArea();
            formState.selectedModel = value || null;
            await syncForm();
        }
    });

    // 枠外クリックで開いているコンボボックスを閉じる
    document.addEventListener('click', (event) => {
        if (!event.target.closest('.searchable-combobox')) {
            document.querySelectorAll('.searchable-combobox.is-open').forEach(box => {
                if (typeof box._closeDropdown === 'function') {
                    box._closeDropdown(true);
                }
            });
        }
    });

    formContainer.addEventListener('input', (event) => {
        const target = event.target;
        if (target.classList && target.classList.contains('combobox-input')) {
            return;
        }

        if (target.id === 'reverse-part-input') {
            formState.reversePartNumber = target.value;
            const reverseSearchBtn = document.getElementById('reverse-search-button');
            if (reverseSearchBtn) {
                reverseSearchBtn.disabled = target.value.trim().length < 3;
            }
            return;
        }

        if (target.id === 'direct-input-text') {
            formState.selectedDirectInputText = target.value.trim();
            const searchButton = document.getElementById('search-button');
            const productInfo = Object.values(PRODUCTS_DATA).find(p => p.name === formState.selectedProduct);
            if (searchButton) {
                searchButton.disabled = !checkFieldsFilled(formState, productInfo);
            }
        }
    });

    formContainer.addEventListener('keydown', async (event) => {
        if (event.key !== 'Enter') return;
        const target = event.target;
        if (target.id === 'direct-input-text') {
            const productInfo = Object.values(PRODUCTS_DATA).find(p => p.name === formState.selectedProduct);
            if (productInfo && checkFieldsFilled(formState, productInfo)) {
                event.preventDefault();
                await executeSearch(formState, productInfo);
            }
        } else if (target.id === 'reverse-part-input') {
            if (formState.reversePartNumber.trim().length >= 3) {
                event.preventDefault();
                await handleReverseSearchResults(formState.reversePartNumber.trim());
            }
        }
    });

    formContainer.addEventListener('click', async (event) => {
        const target = event.target;

        // モード切替タブ
        const modeTab = target.closest('.search-mode-tab');
        if (modeTab) {
            const newMode = modeTab.dataset.mode;
            if (newMode && newMode !== formState.searchMode) {
                formState.searchMode = newMode;
                resetResultArea();
                await renderForm('form-container', formState);
            }
            return;
        }

        // セグメントボタン（オプションタイプ / 検索方法）
        const segmentBtn = target.closest('.segment-btn');
        if (segmentBtn) {
            const field = segmentBtn.dataset.segmentField;
            const value = segmentBtn.dataset.value;
            if (field === 'option-type' && value && value !== formState.selectedOptionType) {
                resetResultArea();
                formState.selectedOptionType = value;
                formState.selectedDirectInputText = null;
                formState.selectedModel = null;
                formState.selectedYear = null;
                await syncForm();
            } else if (field === 'input-type' && value && value !== formState.selectedInputType) {
                resetResultArea();
                formState.selectedInputType = value;
                await syncForm();
            }
            return;
        }

        // メーカーチップボタン
        const makerChip = target.closest('.maker-chip-btn');
        if (makerChip) {
            const field = makerChip.dataset.makerField;
            const value = makerChip.dataset.value;
            if (field === 'maker' && value && value !== formState.selectedMaker) {
                resetResultArea();
                formState.selectedMaker = value;
                formState.selectedModel = null;
                formState.selectedYear = null;
                await syncForm();
            }
            return;
        }

        // 逆引き検索ボタン
        if (target && target.id === 'reverse-search-button' && !target.disabled) {
            if (formState.reversePartNumber.trim().length >= 3) {
                await handleReverseSearchResults(formState.reversePartNumber.trim());
            }
            return;
        }

        // 統一検索ボタン
        if (target && target.id === 'search-button' && !target.disabled) {
            const productInfo = Object.values(PRODUCTS_DATA).find(p => p.name === formState.selectedProduct);
            if (!productInfo || !checkFieldsFilled(formState, productInfo)) {
                return;
            }
            await executeSearch(formState, productInfo);
        }
    });
}

/**
 * 検索結果表示エリアを初期状態にリセットする
 */
function resetResultArea() {
    const messageContainer = document.getElementById('message-container');
    const tableContainer = document.getElementById('results-table-container');
    const exportPdfButton = document.getElementById('export-pdf-button');
    const notesContainer = document.getElementById('notes-list-container');
    const pdfLinkContainer = document.getElementById('pdf-link-container');

    const reverseWrapper = document.getElementById('reverse-results-wrapper');
    if (reverseWrapper) {
        reverseWrapper.remove();
    }

    clearLatestQuickFilter();

    if (tableContainer) {
        tableContainer.classList.remove('reverse-mode', 'latest-compact-mode');
    }

    const standardTable = document.querySelector('.result-table');
    if (standardTable) {
        standardTable.classList.remove('latest-compact-table');
        standardTable.style.display = '';
    }

    if (messageContainer) {
        messageContainer.textContent = '検索結果がここに表示されます。';
        messageContainer.style.display = 'block';
    }
    if (tableContainer) {
        tableContainer.style.display = 'none';
        if (exportPdfButton) {
            exportPdfButton.style.display = 'none';
            exportPdfButton.disabled = true;
        }
    }
    if (notesContainer) {
        notesContainer.style.display = 'none';
    }
    if (pdfLinkContainer) {
        pdfLinkContainer.innerHTML = '';
        pdfLinkContainer.style.display = 'none';
    }
}
