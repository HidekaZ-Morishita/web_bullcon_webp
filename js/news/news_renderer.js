// news_renderer.js
// 製品新着情報カード描画の共通モジュール（専用ページ・トップページ共通）
import { BRAND_STYLE, NEWS_TYPE_STYLE } from './const_data.js';

/**
 * 日付文字列（YYYY年M月D日 または YYYY-MM-DD）を Date オブジェクトへ変換
 */
export function parseNewsDate(item) {
    if (item.publish_date) {
        const m = String(item.publish_date).match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
        if (m) {
            return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
        }
    }
    if (item.date) {
        const m = String(item.date).match(/(\d{4})年(\d{1,2})月(\d{1,2})日/);
        if (m) {
            return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
        }
    }
    return null;
}

/**
 * HTMLエスケープ
 */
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
 * テキスト内の改行を <br> に変換（HTMLエスケープ済み）
 */
function escapeAndBr(str) {
    return escapeHtml(str).replace(/\r?\n/g, '<br>');
}

/**
 * 本文ブロック1件をDOM要素に変換
 * 新構造ブロック (product_link, notice) と 既存ブロック (html, paragraph, heading, image, list) の両対応
 */
export function renderBodyBlock(block) {
    if (!block || !block.type) return null;

    let element = null;

    switch (block.type) {
        case 'product_link': {
            // HTML手書き不要の構造化製品リンクブロック（従来と全く同じ見た目で出力）
            element = document.createElement('div');
            const p = document.createElement('p');
            const b = document.createElement('b');

            const label = (block.label || '').trim();
            const partNo = (block.part_number || '').trim();
            const url = (block.url || '').trim();

            if (label) {
                b.appendChild(document.createTextNode(label));
            }
            if (partNo) {
                const displayPart = partNo.startsWith('『') ? partNo : `『${partNo}』`;
                if (url) {
                    const span = document.createElement('span');
                    span.style.color = 'blue';
                    const a = document.createElement('a');
                    a.href = url;
                    a.target = '_blank';
                    a.rel = 'noopener noreferrer';
                    a.textContent = displayPart;
                    span.appendChild(a);
                    b.appendChild(span);
                } else {
                    b.appendChild(document.createTextNode(displayPart));
                }
            } else if (url) {
                // 品番なしでラベル自体をリンクにするケース（例: GLORIOUS LED FOG BULB）
                b.textContent = '';
                const span = document.createElement('span');
                span.style.color = 'blue';
                const a = document.createElement('a');
                a.href = url;
                a.target = '_blank';
                a.rel = 'noopener noreferrer';
                a.textContent = label || url;
                span.appendChild(a);
                b.appendChild(span);
            }

            p.appendChild(b);
            element.appendChild(p);
            element.style.textAlign = block.align || 'right';
            return element;
        }

        case 'notice': {
            // 強調・お知らせテキストブロック（赤字の販売開始日など）
            element = document.createElement('div');
            const span = document.createElement('span');
            if (block.color) {
                span.style.color = block.color;
            }
            if (block.font_size) {
                span.style.fontSize = block.font_size;
            }
            if (block.bold !== false) {
                span.style.fontWeight = 'bold';
            }
            span.innerHTML = escapeAndBr(block.content || '');
            element.appendChild(span);
            if (block.align) {
                element.style.textAlign = block.align;
            }
            return element;
        }

        case 'html': {
            element = document.createElement('div');
            element.innerHTML = block.content || '';
            break;
        }

        case 'paragraph': {
            element = document.createElement('p');
            if (block.bold) {
                element.style.fontWeight = 'bold';
            }
            element.innerHTML = escapeAndBr(block.content || '');
            break;
        }

        case 'heading': {
            element = document.createElement('h3');
            element.textContent = block.content || '';
            break;
        }

        case 'image': {
            const wrapper = document.createElement('div');
            const img = document.createElement('img');
            img.src = block.url || '';
            img.alt = block.alt || '';
            img.style.height = block.height || '150px';
            img.loading = 'lazy';
            wrapper.appendChild(img);
            if (block.align) {
                wrapper.style.textAlign = block.align;
            }
            return wrapper;
        }

        case 'list': {
            element = document.createElement('ul');
            if (Array.isArray(block.items)) {
                block.items.forEach(itemText => {
                    const liItem = document.createElement('li');
                    liItem.textContent = itemText;
                    element.appendChild(liItem);
                });
            }
            break;
        }

        default:
            console.warn('Unknown block type:', block.type);
            return null;
    }

    if (element && block.align) {
        element.style.textAlign = block.align;
    }
    return element;
}

/**
 * 1件分の製品新着情報 <li class="product-item"> を生成
 * @param {object} item
 * @param {{ layout?: 'list' | 'top' }} options
 */
export function renderProductNewsItem(item, options = {}) {
    const layout = options.layout || 'list';
    const currentDate = new Date();
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(currentDate.getDate() - 7);

    const newsType = item.newsType || item.type || '新製品情報';
    const brands = Array.isArray(item.brands)
        ? item.brands
        : (Array.isArray(item.brand) ? item.brand : (item.brand ? [item.brand] : []));
    const products = Array.isArray(item.product) ? item.product : (item.product ? [item.product] : []);

    const li = document.createElement('li');
    li.classList.add('product-item');

    // --- ヘッダー ---
    const headerContainer = document.createElement('div');
    headerContainer.classList.add('product-info-header');

    const dateSpan = document.createElement('span');
    dateSpan.classList.add('product-date');
    dateSpan.textContent = item.date || '';

    const titleContainer = document.createElement('div');
    titleContainer.classList.add('product-title');
    if (products.length > 0) {
        const productNamesList = document.createElement('ul');
        productNamesList.classList.add('product-names');
        products.forEach(prodName => {
            const productLi = document.createElement('li');
            productLi.textContent = prodName;
            productNamesList.appendChild(productLi);
        });
        titleContainer.appendChild(productNamesList);
    }

    const typeAndBadgeContainer = document.createElement('div');
    typeAndBadgeContainer.classList.add('type-and-badge-container');

    const newsTypeLabel = document.createElement('span');
    newsTypeLabel.classList.add('products-news-label', 'news-type-label-item');
    newsTypeLabel.textContent = newsType;

    const newsTypeStyle = NEWS_TYPE_STYLE[newsType];
    if (newsTypeStyle) {
        newsTypeLabel.style.color = newsTypeStyle.color;
        newsTypeLabel.style.borderColor = newsTypeStyle.borderColor;
    } else {
        newsTypeLabel.style.color = '#6c757d';
        newsTypeLabel.style.borderColor = '#6c757d';
    }
    typeAndBadgeContainer.appendChild(newsTypeLabel);

    const newsDate = parseNewsDate(item);
    if (newsDate && newsDate > sevenDaysAgo) {
        const newBadge = document.createElement('span');
        newBadge.textContent = 'New';
        newBadge.classList.add('new-badge');
        typeAndBadgeContainer.prepend(newBadge);
    }

    headerContainer.appendChild(dateSpan);
    headerContainer.appendChild(titleContainer);
    headerContainer.appendChild(typeAndBadgeContainer);
    li.appendChild(headerContainer);

    // --- ボディ ---
    const productInfoBody = document.createElement('div');
    productInfoBody.classList.add('product-info-body');

    const carModelInfoGroup = document.createElement('div');
    carModelInfoGroup.classList.add('car-model-info-group');

    // メーカーラベル
    const filteredBrands = brands.filter(b => b && b !== 'ALL');
    if (filteredBrands.length > 0 && !brands.includes('ALL')) {
        const brandLabelsGroup = document.createElement('div');
        brandLabelsGroup.classList.add('brand-labels-group');
        filteredBrands.forEach(brandName => {
            const brandLabel = document.createElement('span');
            brandLabel.classList.add('products-news-label', 'brand-label-item');
            brandLabel.textContent = brandName;
            const brandStyle = BRAND_STYLE[brandName];
            if (brandStyle) {
                brandLabel.style.color = brandStyle.color;
                brandLabel.style.borderColor = brandStyle.borderColor;
            } else {
                brandLabel.style.color = '#6c757d';
                brandLabel.style.borderColor = '#6c757d';
            }
            brandLabelsGroup.appendChild(brandLabel);
        });
        if (layout === 'top') {
            carModelInfoGroup.appendChild(brandLabelsGroup);
        } else {
            productInfoBody.appendChild(brandLabelsGroup);
        }
    }

    const contextGroup = document.createElement('div');
    contextGroup.classList.add('context-group');

    // 対象車種
    if (Array.isArray(item.car_models) && item.car_models.length > 0) {
        const carModelInfoDiv = document.createElement('div');
        carModelInfoDiv.classList.add('car-model-info');
        let carModelText = '<span class="car-model-label">対象車種：</span>';
        item.car_models.forEach(carModel => {
            const plain = carModel.plane_text || carModel.plain_text;
            if (plain) {
                carModelText += `<span class="car-model"><span class="plane-text">${plain}</span></span>`;
            } else {
                let carSpecification = '';
                if (carModel.specification) {
                    // 仕様内の \n は <br> へ（既存の <br> もそのまま維持）
                    const specHtml = String(carModel.specification).replace(/\r?\n/g, '<br>');
                    carSpecification = `<span class="specification">${specHtml}</span>`;
                }
                carModelText += `<span class="car-model"><span class="model-name">・${carModel.model_name || ''}</span>${carSpecification}</span>`;
            }
        });
        carModelInfoDiv.innerHTML = carModelText;
        carModelInfoGroup.appendChild(carModelInfoDiv);
    }
    contextGroup.appendChild(carModelInfoGroup);

    // 本文ブロック
    const bodyDiv = document.createElement('div');
    bodyDiv.classList.add('product-fulltext-body');
    if (Array.isArray(item.body)) {
        item.body.forEach(block => {
            const el = renderBodyBlock(block);
            if (el) {
                bodyDiv.appendChild(el);
            }
        });
    }
    contextGroup.appendChild(bodyDiv);

    productInfoBody.appendChild(contextGroup);
    li.appendChild(productInfoBody);

    return li;
}
