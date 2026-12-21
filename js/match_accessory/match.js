// match.js
import { renderForm } from './form_ui.js?v=20261221_32';
import { setupEventListeners } from './event_handler.js?v=20261221_32';
import {
    exportTableToPdf,
    captureResultCanvas,
    buildPdfPreviewUrlFromCanvas,
    savePdfFromCanvas
} from './result_table_exporter.js?v=20261221_31';

import { getCompatibilityData } from './match_api_client.js';
import { loadProductUrlMap } from './product_url_loader.js';

const CAR_MODEL_API = '../../api/web_page/get_car_model.php';
const MONITOR_NUMBER_LIST_API = '../../api/web_page/get_monitor_list.php';
const NOTE_LIST_API = '../../api/web_page/get_note_list.php';

const sharedCache = window.__bullconMatchCache || (window.__bullconMatchCache = {
    carModel: null,
    monitorNumber: null,
    notes: null
});

// DOM読み込み後の初期処理（モジュールクエリ違いでの二重初期化を防止）
if (!window.__bullconMatchInitRegistered) {
    window.__bullconMatchInitRegistered = true;
    document.addEventListener('DOMContentLoaded', async() => {
    // 必要なデータをAPIから取得し、キャッシュに保存（初回アクセス時のみ実行）
    await initializeAndGetCarModel();
    await initializeAndGetMonitorNumber();
    await initializeAndGetMapNotes();

    // フォームを初期描画
    // この時点ではformStateが空なので、製品選択のみが表示されます
    renderForm('form-container', {
        searchMode: 'car',
        selectedProduct: null,
        selectedOptionType: 'maker',
        selectedInputType: 'select',
        selectedMaker: null,
        selectedModel: null,
        selectedYear: null
    });

    // フォームの変更やクリックイベントのリスナーを設定
    setupEventListeners();

    // 適合結果テーブルのPDF出力ボタンのイベント処理
    const exportButton    = document.getElementById('export-pdf-button');
    const pdfDialog       = document.getElementById('pdf-export-dialog');
    const pdfDialogCancel = document.getElementById('pdf-dialog-cancel');
    const pdfDialogPreview = document.getElementById('pdf-dialog-preview');
    const pdfDialogSave   = document.getElementById('pdf-dialog-save');
    const pdfPreviewFrame = document.getElementById('pdf-preview-frame');
    const pdfPreviewLoading = document.getElementById('pdf-preview-loading');

    let currentPreviewUrl = null; // 現在のプレビューBlobURL（不要になったら解放する）
    let cachedPdfCanvas = null;   // モーダル表示中のキャプチャ済みCanvas（向き・サイズ切替時の即時再描画用）
    let previewRequestSeq = 0;

    const resetPdfDialogState = () => {
        previewRequestSeq++;
        pdfDialog.classList.remove('preview-active');
        pdfPreviewFrame.src = '';
        pdfPreviewLoading.style.display = 'none';
        if (pdfDialogPreview) pdfDialogPreview.disabled = false;
        cachedPdfCanvas = null;
        if (currentPreviewUrl) {
            URL.revokeObjectURL(currentPreviewUrl);
            currentPreviewUrl = null;
        }
    };

    /** モーダルを閉じ、プレビュー状態をリセットする */
    const closePdfDialog = () => {
        pdfDialog.close();
        resetPdfDialogState();
    };

    /** 現在の設定（用紙の向き・サイズ）でプレビューを自動生成・更新する */
    const renderPdfPreview = async ({ forceCapture = false } = {}) => {
        const reqSeq = ++previewRequestSeq;
        const orientation = document.querySelector('input[name="pdf-orientation"]:checked')?.value || 'landscape';
        const format = document.getElementById('pdf-format-select')?.value || 'a4';

        pdfDialog.classList.add('preview-active');
        pdfPreviewLoading.style.display = 'flex';
        if (pdfDialogPreview) pdfDialogPreview.disabled = true;

        try {
            if (forceCapture || !cachedPdfCanvas) {
                cachedPdfCanvas = await captureResultCanvas('result');
            }
            if (reqSeq !== previewRequestSeq || !pdfDialog.open) return;

            const blobUrl = buildPdfPreviewUrlFromCanvas(cachedPdfCanvas, { orientation, format });
            if (currentPreviewUrl) {
                URL.revokeObjectURL(currentPreviewUrl);
            }
            currentPreviewUrl = blobUrl;
            pdfPreviewFrame.src = blobUrl;
        } catch (error) {
            console.error('プレビュー生成エラー:', error);
        } finally {
            if (reqSeq === previewRequestSeq) {
                pdfPreviewLoading.style.display = 'none';
                if (pdfDialogPreview) pdfDialogPreview.disabled = false;
            }
        }
    };

    if (exportButton && pdfDialog) {

        // ボタン押下でモーダルを開き、デフォルト横向きプレビューを即時表示
        exportButton.addEventListener('click', () => {
            const landscapeRadio = document.querySelector('input[name="pdf-orientation"][value="landscape"]');
            if (landscapeRadio) landscapeRadio.checked = true;
            cachedPdfCanvas = null;
            pdfDialog.showModal();
            renderPdfPreview({ forceCapture: true });
        });

        // キャンセルでモーダルを閉じる
        pdfDialogCancel.addEventListener('click', closePdfDialog);

        // Escキーでモーダルを閉じた場合もリセット
        pdfDialog.addEventListener('close', resetPdfDialogState);

        // 用紙の向き・用紙サイズを変更したら自動でプレビューを更新（ファイル名変更時は再描画しない）
        pdfDialog.addEventListener('change', (event) => {
            const target = event.target;
            if (target?.name === 'pdf-orientation' || target?.id === 'pdf-format-select') {
                renderPdfPreview();
            }
        });

        // 「プレビュー更新」ボタン（手動再生成）
        pdfDialogPreview.addEventListener('click', () => {
            renderPdfPreview({ forceCapture: true });
        });

        // 「PDFを保存」ボタン
        pdfDialogSave.addEventListener('click', async () => {
            const orientation = document.querySelector('input[name="pdf-orientation"]:checked')?.value || 'landscape';
            const format = document.getElementById('pdf-format-select')?.value || 'a4';
            const rawFilename = document.getElementById('pdf-filename-input')?.value.trim() || 'compatibility_result';
            const canvasToSave = cachedPdfCanvas;

            closePdfDialog();

            pdfDialogSave.disabled = true;
            try {
                if (canvasToSave) {
                    savePdfFromCanvas(canvasToSave, { orientation, format, filename: rawFilename });
                } else {
                    await exportTableToPdf('result', { orientation, format, filename: rawFilename });
                }
            } finally {
                pdfDialogSave.disabled = false;
            }
        });
    }
    });
}

/**
 * 車種モデルデータをAPIから取得し、キャッシュする
 * @returns {Promise<object>} 車種モデルデータ
 */
const initializeAndGetCarModel = async() => {
    if (sharedCache.carModel) {
        return sharedCache.carModel;
    }
    const carModel = await getCompatibilityData(CAR_MODEL_API , "");
    sharedCache.carModel = carModel;
    return carModel;
};

/**
 * モニター品番リストをAPIから取得し、キャッシュする
 * @returns {Promise<object>} モニター品番リスト
 */
const initializeAndGetMonitorNumber = async() => {
    if (sharedCache.monitorNumber) {
        return sharedCache.monitorNumber;
    }
    const monitorNumberList = await getCompatibilityData(MONITOR_NUMBER_LIST_API , "");
    sharedCache.monitorNumber = monitorNumberList;
    return monitorNumberList;
};

/**
 * 注意事項リストをAPIから取得し、キャッシュする
 * @returns {Promise<object>} 注意事項リスト
 */
const initializeAndGetMapNotes = async() => {
    if (sharedCache.notes) {
        return sharedCache.notes;
    }
    const noteList = await getCompatibilityData(NOTE_LIST_API , "");

    const notesMap = {
        'televing': noteList.notes_tving || [],
        'magicone_bk_un': noteList.notes_back_camera || [],
        'magicone_bk_ha': noteList.notes_back_camera || [],
        'magicone_rm_un': noteList.notes_rearmonitor_vtr_hdmi || [],
        'magicone_rm_ha': noteList.notes_rearmonitor_vtr_hdmi || [],
        'magicone_vtr_hdmi': noteList.notes_rearmonitor_vtr_hdmi || [],
        'camera_selector': noteList.notes_camera_selector || [],
        'steering_swt_ctrl': noteList.notes_steering_switch_controller || [],
        'dvd_cd_player': noteList.notes_dvd_player || []
    };
    sharedCache.notes = notesMap;
    return notesMap;
};

export {
    initializeAndGetCarModel,
    initializeAndGetMonitorNumber,
    initializeAndGetMapNotes
};
