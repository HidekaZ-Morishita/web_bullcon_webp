import { buildLegacyPdfTableElement } from './result_renderer.js?v=20261221_29';

// ライブラリの動的取得関数（Rocket Loader等による遅延読み込みに対応）
function _getHtml2Canvas() {
    return window.html2canvas || null;
}

function _getJsPdf() {
    if (window.jspdf && window.jspdf.jsPDF) {
        return window.jspdf.jsPDF;
    }
    if (window.jsPDF) {
        return window.jsPDF;
    }
    return null;
}

// キャプチャの高さが確定するのを待つための遅延時間 (ミリ秒)
const CAPTURE_DELAY_MS = 100;

// PDF出力用の圧縮スタイルを緩和し、視認性を重視
const PDF_COMPRESSION_STYLE = `
    /* ラッパー全体にパディングを適用し、PDF端からの余白を確保 */
    #pdf-capture-wrapper {
        box-sizing: border-box !important;
        padding: 14px !important;
        background-color: #ffffff !important;
    }
    #pdf-capture-wrapper *,
    #pdf-capture-wrapper *::before,
    #pdf-capture-wrapper *::after {
        box-sizing: border-box !important;
    }
    /* スクロールコンテナの高さ制限・スクロールバーを解除して全行を出力 */
    #pdf-capture-wrapper #results-table-container {
        max-height: none !important;
        overflow: visible !important;
        box-shadow: none !important;
    }
    /* ヘッダーのsticky固定を解除（PDF化時のズレ防止） */
    #pdf-capture-wrapper thead {
        position: static !important;
    }
    /* テーブル全体の文字サイズを緩和 */
    #pdf-capture-wrapper, #pdf-capture-wrapper table, #pdf-capture-wrapper p, #pdf-capture-wrapper li {
        font-size: 10pt !important;
        line-height: 1.4 !important;
    }
    /* セル（th, td）のパディングをバランスよく設定 */
    #pdf-capture-wrapper th, #pdf-capture-wrapper td {
        padding: 6px 7px !important;
    }
    /* テーブルのボーダー間隔を詰める */
    #pdf-capture-wrapper table {
        border-collapse: collapse !important;
    }
    /* 注意事項リストのグリッド・負インデントによる文字欠けを防止 */
    #pdf-capture-wrapper #notes-list-container ul,
    #pdf-capture-wrapper #notes-list-container ol {
        padding-left: 0 !important;
        margin-top: 6px !important;
        margin-bottom: 6px !important;
    }
    #pdf-capture-wrapper #notes-list-container li {
        display: flex !important;
        align-items: flex-start !important;
        gap: 4px !important;
        padding: 3px 0 !important;
        text-indent: 0 !important;
        overflow: visible !important;
    }
    #pdf-capture-wrapper #notes-list-container .note-number {
        flex: 0 0 54px !important;
        white-space: nowrap !important;
    }
    #pdf-capture-wrapper #notes-list-container .note-text {
        flex: 1 !important;
    }
`;

// ------------------------------------
// 内部共通関数
// ------------------------------------

/**
 * テーブル要素をhtml2canvasでキャプチャする内部共通関数
 * @param {string} tableContainerId - テーブルコンテナのID
 * @returns {Promise<{canvas: HTMLCanvasElement, cleanup: Function}>}
 */
async function _captureTableToCanvas(tableContainerId) {
    const html2canvasLib = _getHtml2Canvas();
    const jsPdfLib = _getJsPdf();
    if (!html2canvasLib || !jsPdfLib) {
        throw new Error('PDF出力ライブラリがロードされていません。ライブラリのロードを確認してください。');
    }


    const reverseWrapper = document.getElementById('reverse-results-wrapper');
    const standardTableContainer = document.getElementById('results-table-container');
    const standardTable = standardTableContainer ? standardTableContainer.querySelector('.result-table') : null;

    let targetElementToCapture = null;
    let isReverseMode = false;
    let isGeneratedLegacyTable = false;

    if (reverseWrapper && reverseWrapper.children.length > 0) {
        targetElementToCapture = reverseWrapper;
        isReverseMode = true;
    } else {
        // コンパクト結果表示中は、価格・○×機能をすべて展開した旧デザインテーブルをPDF用に生成する
        const legacyTable = buildLegacyPdfTableElement();
        if (legacyTable) {
            targetElementToCapture = legacyTable;
            isGeneratedLegacyTable = true;
        } else if (standardTableContainer && standardTable && standardTableContainer.style.display !== 'none') {
            targetElementToCapture = standardTableContainer;
        } else {
            const fallbackContainer = document.getElementById(tableContainerId) || document.getElementById('result');
            if (fallbackContainer) {
                targetElementToCapture = fallbackContainer;
            }
        }
    }

    if (!targetElementToCapture) {
        throw new Error('PDF出力対象の適合結果テーブルが見つかりません。');
    }

    // スタイル変更前の状態を保存
    const originalBodyOverflowX = document.body.style.overflowX;

    // bodyのoverflow-xを解除
    document.body.style.overflowX = 'visible';

    // 一時的な統合ラッパーを作成
    const tempWrapper = document.createElement('div');
    tempWrapper.id = 'pdf-capture-wrapper';

    const styleElement = document.createElement('style');
    styleElement.textContent = PDF_COMPRESSION_STYLE;
    tempWrapper.appendChild(styleElement);

    // 表示中の対象コンテンツを追加（生成した旧テーブルはそのまま、既存DOMはクローン）
    const capturedNode = isGeneratedLegacyTable ? targetElementToCapture : targetElementToCapture.cloneNode(true);
    capturedNode.querySelectorAll('thead').forEach(th => {
        th.style.position = 'static';
    });
    tempWrapper.appendChild(capturedNode);

    // 標準モードかつ注意事項が表示されている場合、注意事項をクローンして追加
    const originalNotesContainer = document.getElementById('notes-list-container');
    if (!isReverseMode && originalNotesContainer && originalNotesContainer.style.display !== 'none') {
        tempWrapper.appendChild(originalNotesContainer.cloneNode(true));
    }


    // 画面外に配置
    Object.assign(tempWrapper.style, {
        position: 'absolute',
        left: '-9999px',
        top: '0',
        zIndex: '9999',
        overflow: 'visible',
        maxWidth: 'none',
        maxHeight: 'none',
        width: 'fit-content',
    });
    document.body.appendChild(tempWrapper);

    // レイアウト計算完了のための遅延
    await new Promise(resolve => setTimeout(resolve, CAPTURE_DELAY_MS));

    const captureWidth = Math.ceil(Math.max(tempWrapper.scrollWidth, tempWrapper.offsetWidth)) + 2;
    const captureHeight = Math.ceil(Math.max(tempWrapper.scrollHeight, tempWrapper.offsetHeight)) + 2;
    tempWrapper.style.width = `${captureWidth}px`;

    // html2canvas がベースライン計測に使う 1x1 GIF へ style.css の `img { height: 10px; }` が当たると
    // 全テキストが上方向へズレるため、キャプチャ中だけ data:image/gif の高さをリセットする
    const baselineFixCss = 'img[src^="data:image/gif"] { height: auto !important; width: auto !important; display: inline !important; vertical-align: baseline !important; }';
    const baselineFixStyle = document.createElement('style');
    baselineFixStyle.textContent = baselineFixCss;
    document.head.appendChild(baselineFixStyle);

    // 大量レコード時にブラウザのCanvas最大サイズ上限を超えないようスケールを自動調整
    const MAX_CANVAS_DIM = 14000;
    const maxDim = Math.max(captureWidth, captureHeight, 1);
    const renderScale = Math.min(2, MAX_CANVAS_DIM / maxDim);

    let canvas;
    try {
        canvas = await html2canvasLib(tempWrapper, {
            scale: renderScale,
            useCORS: true,
            allowTaint: true,
            scrollX: 0,
            scrollY: 0,
            width: captureWidth,
            height: captureHeight,
            onclone: (clonedDoc) => {
                const clonedFix = clonedDoc.createElement('style');
                clonedFix.textContent = baselineFixCss;
                clonedDoc.head.appendChild(clonedFix);
            }
        });
    } catch (err) {
        if (baselineFixStyle.parentNode) baselineFixStyle.parentNode.removeChild(baselineFixStyle);
        document.body.style.overflowX = originalBodyOverflowX;
        if (tempWrapper.parentNode) tempWrapper.parentNode.removeChild(tempWrapper);
        throw err;
    }

    // クリーンアップ関数（呼び出し元が責任を持って実行する）
    const cleanup = () => {
        document.body.style.overflowX = originalBodyOverflowX;
        if (baselineFixStyle.parentNode) {
            baselineFixStyle.parentNode.removeChild(baselineFixStyle);
        }
        if (tempWrapper.parentNode) {
            tempWrapper.parentNode.removeChild(tempWrapper);
        }
    };


    return { canvas, cleanup };
}

/**
 * canvasからjsPDFインスタンスを生成する内部関数
 * @param {HTMLCanvasElement} canvas
 * @param {{ orientation?: string, format?: string }} options
 * @returns {object} jsPDF インスタンス
 */
function _buildPdfFromCanvas(canvas, { orientation = 'landscape', format = 'a4' } = {}) {
    const jsPdfLib = _getJsPdf();
    if (!jsPdfLib) {
        throw new Error('PDF出力ライブラリ(jsPDF)が見つかりません。');
    }
    const pdf = new jsPdfLib({ orientation, unit: 'mm', format });

    const pdfWidth = pdf.internal.pageSize.getWidth();
    const pdfHeight = pdf.internal.pageSize.getHeight();
    const margin = 6; // 各ページの四辺余白 (mm)
    const contentWidth = pdfWidth - margin * 2;
    const contentHeight = pdfHeight - margin * 2;

    const pxPerMm = canvas.width / contentWidth;
    const pageSliceHeightPx = Math.max(1, Math.floor(contentHeight * pxPerMm));

    let offsetY = 0;
    let pageIndex = 0;

    while (offsetY < canvas.height) {
        if (pageIndex > 0) pdf.addPage();

        const sliceHeightPx = Math.min(pageSliceHeightPx, canvas.height - offsetY);
        const pageCanvas = document.createElement('canvas');
        pageCanvas.width = canvas.width;
        pageCanvas.height = sliceHeightPx;

        const ctx = pageCanvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, pageCanvas.width, pageCanvas.height);
        ctx.drawImage(canvas, 0, offsetY, canvas.width, sliceHeightPx, 0, 0, canvas.width, sliceHeightPx);

        const sliceHeightMm = sliceHeightPx / pxPerMm;
        const pageImgData = pageCanvas.toDataURL('image/jpeg', 0.98);
        pdf.addImage(pageImgData, 'JPEG', margin, margin, contentWidth, sliceHeightMm);

        offsetY += sliceHeightPx;
        pageIndex++;
    }

    return pdf;
}

// ------------------------------------
// 公開API
// ------------------------------------

/**
 * 適合結果テーブルをCanvasにキャプチャして返す（向き・用紙サイズ変更時の高速再生成用）
 * @param {string} tableContainerId
 * @returns {Promise<HTMLCanvasElement>}
 */
export async function captureResultCanvas(tableContainerId) {
    const { canvas, cleanup } = await _captureTableToCanvas(tableContainerId);
    cleanup();
    return canvas;
}

/**
 * キャプチャ済みCanvasからPDFプレビュー用 Blob URL を生成する
 * @param {HTMLCanvasElement} canvas
 * @param {{ orientation?: string, format?: string }} [options]
 * @returns {string}
 */
export function buildPdfPreviewUrlFromCanvas(canvas, options = {}) {
    const { orientation = 'landscape', format = 'a4' } = options;
    const pdf = _buildPdfFromCanvas(canvas, { orientation, format });
    return pdf.output('bloburl');
}

/**
 * キャプチャ済みCanvasからPDFを保存する
 * @param {HTMLCanvasElement} canvas
 * @param {{ orientation?: string, format?: string, filename?: string }} [options]
 */
export function savePdfFromCanvas(canvas, options = {}) {
    const {
        orientation = 'landscape',
        format = 'a4',
        filename = 'compatibility_result',
    } = options;
    const pdf = _buildPdfFromCanvas(canvas, { orientation, format });
    pdf.save(`${filename}.pdf`);
}

/**
 * 適合結果テーブルと注意事項を統合してPDFとして保存する
 * @param {string} tableContainerId - テーブルコンテナのID ('result' など)
 * @param {object} [options] - PDF出力オプション
 * @param {string} [options.orientation='landscape'] - 用紙の向き ('landscape' | 'portrait')
 * @param {string} [options.format='a4'] - 用紙サイズ ('a4' | 'a3' | 'letter')
 * @param {string} [options.filename='compatibility_result'] - 保存ファイル名（拡張子なし）
 */
export async function exportTableToPdf(tableContainerId, options = {}) {
    const {
        orientation = 'landscape',
        format = 'a4',
        filename = 'compatibility_result',
    } = options;

    const exportButton = document.getElementById('export-pdf-button');
    if (exportButton) exportButton.disabled = true;

    let cleanup = null;
    try {
        const { canvas, cleanup: _cleanup } = await _captureTableToCanvas(tableContainerId);
        cleanup = _cleanup;
        const pdf = _buildPdfFromCanvas(canvas, { orientation, format });
        pdf.save(`${filename}.pdf`);
    } catch (error) {
        console.error('PDF生成中にエラーが発生しました:', error);
    } finally {
        if (cleanup) cleanup();
        if (exportButton) exportButton.disabled = false;
    }
}

/**
 * 適合結果テーブルのPDFプレビュー用 Blob URL を生成して返す
 * ※ 返却したURLは不要になったタイミングで URL.revokeObjectURL() で解放すること
 * @param {string} tableContainerId - テーブルコンテナのID ('result' など)
 * @param {object} [options] - PDF出力オプション
 * @param {string} [options.orientation='landscape'] - 用紙の向き ('landscape' | 'portrait')
 * @param {string} [options.format='a4'] - 用紙サイズ ('a4' | 'a3' | 'letter')
 * @returns {Promise<string>} PDFのBlob URL
 */
export async function generatePdfPreviewUrl(tableContainerId, options = {}) {
    const { orientation = 'landscape', format = 'a4' } = options;
    const { canvas, cleanup } = await _captureTableToCanvas(tableContainerId);
    try {
        const pdf = _buildPdfFromCanvas(canvas, { orientation, format });
        return pdf.output('bloburl');
    } finally {
        cleanup();
    }
}
