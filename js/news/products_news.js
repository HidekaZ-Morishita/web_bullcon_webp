// products_news.js
// 製品新着情報 専用ページスクリプト（MySQL API配信＋既存JSONフォールバック対応）
import { BRAND_STYLE, NEWS_TYPE_STYLE } from './const_data.js';
import { renderProductNewsItem, parseNewsDate } from './news_renderer.js';

const NEWS_API_URL = '../../api/web_page/get_product_news.php';
const FALLBACK_JSON_FILES = [
    './products_news/av_accessory_news_data.json',
    './products_news/car_accessory_news_data.json'
];

document.addEventListener('DOMContentLoaded', () => {
    const productsList = document.getElementById('products-list');
    const newsTypeTabsContainer = document.getElementById('news-type-tabs');
    const brandTabsContainer = document.getElementById('brand-tabs');
    const searchInput = document.getElementById('search-input');
    const searchButton = document.getElementById('search-button');
    const paginationContainer = document.getElementById('pagination-container');

    if (!productsList || !newsTypeTabsContainer || !brandTabsContainer || !searchInput || !searchButton || !paginationContainer) {
        console.error('必要なDOM要素が見つかりませんでした。');
        return;
    }

    const ITEMS_PER_PAGE = 10;
    let currentNewsType = 'all';
    let currentBrand = 'all';
    let searchTerm = '';
    let searchTimeout = null;
    let currentPage = 1;
    let totalPages = 1;

    // フォールバック用クライアントキャッシュ（API接続不可時のみ使用）
    let fallbackAllData = null;

    const DYNAMIC_NEWS_TYPES = ['all', ...Object.keys(NEWS_TYPE_STYLE).filter(key => key !== 'その他')];
    const DYNAMIC_BRANDS = ['all', ...Object.keys(BRAND_STYLE)];

    function createTabItem(value, text, currentActiveValue, isNewsTypeTab) {
        const tab = document.createElement('div');
        tab.classList.add('tab-item');
        if (currentActiveValue === value) {
            tab.classList.add('active');
        }
        if (isNewsTypeTab) {
            tab.dataset.type = value;
        } else {
            tab.dataset.brand = value;
        }
        tab.textContent = text;
        return tab;
    }

    function renderNewsTypeTabs() {
        newsTypeTabsContainer.innerHTML = '';
        DYNAMIC_NEWS_TYPES.forEach(type => {
            const tabText = type === 'all' ? 'すべて' : type;
            newsTypeTabsContainer.appendChild(createTabItem(type, tabText, currentNewsType, true));
        });
    }

    function renderBrandTabs() {
        brandTabsContainer.innerHTML = '';
        DYNAMIC_BRANDS.forEach(brand => {
            const tabText = brand === 'all' ? 'すべて' : brand;
            brandTabsContainer.appendChild(createTabItem(brand, tabText, currentBrand, false));
        });
    }

    /**
     * API経由で取得し、失敗した場合は既存JSONへフォールバック
     */
    async function loadAndRender(pageNumber, shouldScroll = false) {
        currentPage = pageNumber;

        const params = new URLSearchParams({
            mode: 'list',
            page: String(pageNumber),
            limit: String(ITEMS_PER_PAGE),
            type: currentNewsType,
            brand: currentBrand,
        });
        if (searchTerm) {
            params.set('q', searchTerm);
        }

        try {
            const res = await fetch(`${NEWS_API_URL}?${params.toString()}`, {
                cache: 'no-store',
                headers: { 'X-Requested-With': 'XMLHttpRequest' }
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const data = await res.json();
            if (!data || !data.success || !Array.isArray(data.items)) {
                throw new Error('Invalid API response');
            }

            totalPages = data.total_pages || 1;
            renderItems(data.items);
            renderPagination();
            if (shouldScroll) {
                window.scrollTo({ top: 0 });
            }
            return;
        } catch (apiError) {
            console.warn('API取得に失敗したため、既存JSONフォールバックを使用します:', apiError);
        }

        // 既存JSONフォールバック
        try {
            if (!fallbackAllData) {
                const dataArray = await Promise.all(
                    FALLBACK_JSON_FILES.map(file => fetch(file).then(r => {
                        if (!r.ok) throw new Error(r.statusText);
                        return r.json();
                    }))
                );
                fallbackAllData = [].concat(...dataArray).map(item => {
                    const newsType = DYNAMIC_NEWS_TYPES.includes(item.type) && item.type !== 'その他' ? item.type : '新製品情報';
                    const brands = Array.isArray(item.brand) ? item.brand : (item.brand ? [item.brand] : []);
                    return { ...item, newsType, brands };
                }).sort((a, b) => {
                    const da = parseNewsDate(a) || new Date(0);
                    const db = parseNewsDate(b) || new Date(0);
                    return db - da;
                });
            }

            const qLower = searchTerm.toLowerCase();
            const filtered = fallbackAllData.filter(item => {
                if (currentNewsType !== 'all' && item.newsType !== currentNewsType) return false;
                if (currentBrand !== 'all' && !item.brands.includes('ALL') && !item.brands.includes(currentBrand)) return false;
                if (qLower) {
                    const hay = [
                        item.date || '',
                        item.newsType || '',
                        ...(item.product || []),
                        ...(item.brands || []),
                        ...(item.car_models || []).map(c => `${c.model_name || ''} ${c.specification || ''} ${c.plane_text || ''}`),
                        ...(item.body || []).map(b => b.content || b.label || b.part_number || '')
                    ].join(' ').toLowerCase();
                    if (!hay.includes(qLower)) return false;
                }
                return true;
            });

            totalPages = Math.max(1, Math.ceil(filtered.length / ITEMS_PER_PAGE));
            const startIndex = (currentPage - 1) * ITEMS_PER_PAGE;
            renderItems(filtered.slice(startIndex, startIndex + ITEMS_PER_PAGE));
            renderPagination();
            if (shouldScroll) {
                window.scrollTo({ top: 0 });
            }
        } catch (err) {
            console.error('製品情報の読み込みに失敗しました:', err);
            productsList.innerHTML = '<li class="product-item">製品情報を読み込めませんでした。</li>';
            paginationContainer.innerHTML = '';
        }
    }

    function renderItems(items) {
        productsList.innerHTML = '';
        if (!items || items.length === 0) {
            productsList.innerHTML = '<li class="product-item">該当する製品情報は見つかりませんでした。</li>';
            return;
        }
        items.forEach(item => {
            productsList.appendChild(renderProductNewsItem(item, { layout: 'list' }));
        });
    }

    function createPaginationButton(value, text, isEnabled) {
        const button = document.createElement('button');
        button.classList.add('pagination-button');
        button.textContent = text;
        button.dataset.page = value;
        if (typeof value === 'number') {
            if (value === currentPage) {
                button.classList.add('active');
                button.disabled = true;
            }
        } else if (!isEnabled) {
            button.classList.add('disabled');
            button.disabled = true;
        }
        return button;
    }

    function renderPagination() {
        paginationContainer.innerHTML = '';
        if (totalPages <= 1) return;

        paginationContainer.appendChild(createPaginationButton('prev', '前へ', currentPage > 1));

        const maxPageButtons = 5;
        let startPage = Math.max(1, currentPage - Math.floor(maxPageButtons / 2));
        let endPage = Math.min(totalPages, startPage + maxPageButtons - 1);
        if (endPage - startPage + 1 < maxPageButtons) {
            startPage = Math.max(1, endPage - maxPageButtons + 1);
        }

        for (let i = startPage; i <= endPage; i++) {
            paginationContainer.appendChild(createPaginationButton(i, i.toString(), i === currentPage));
        }

        paginationContainer.appendChild(createPaginationButton('next', '次へ', currentPage < totalPages));

        const pageInfo = document.createElement('span');
        pageInfo.classList.add('page-info');
        pageInfo.textContent = `全 ${totalPages} ページ`;
        paginationContainer.appendChild(pageInfo);
    }

    newsTypeTabsContainer.addEventListener('click', (event) => {
        const clickedTab = event.target.closest('.tab-item');
        if (clickedTab) {
            newsTypeTabsContainer.querySelectorAll('.tab-item').forEach(tab => tab.classList.remove('active'));
            clickedTab.classList.add('active');
            currentNewsType = clickedTab.dataset.type;
            renderBrandTabs();
            loadAndRender(1, true);
        }
    });

    brandTabsContainer.addEventListener('click', (event) => {
        const clickedTab = event.target.closest('.tab-item');
        if (clickedTab) {
            brandTabsContainer.querySelectorAll('.tab-item').forEach(tab => tab.classList.remove('active'));
            clickedTab.classList.add('active');
            currentBrand = clickedTab.dataset.brand;
            loadAndRender(1, true);
        }
    });

    searchButton.addEventListener('click', () => {
        clearTimeout(searchTimeout);
        searchTerm = searchInput.value.trim();
        loadAndRender(1, true);
    });

    searchInput.addEventListener('input', () => {
        clearTimeout(searchTimeout);
        searchTimeout = setTimeout(() => {
            searchTerm = searchInput.value.trim();
            loadAndRender(1, false);
        }, 300);
    });

    searchInput.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
            clearTimeout(searchTimeout);
            searchTerm = searchInput.value.trim();
            loadAndRender(1, true);
        }
    });

    paginationContainer.addEventListener('click', (event) => {
        const clickedButton = event.target.closest('.pagination-button');
        if (clickedButton && !clickedButton.disabled) {
            const pageValue = clickedButton.dataset.page;
            let newPage = currentPage;
            if (pageValue === 'prev') {
                newPage = Math.max(1, currentPage - 1);
            } else if (pageValue === 'next') {
                newPage = Math.min(totalPages, currentPage + 1);
            } else {
                newPage = parseInt(pageValue, 10);
            }
            loadAndRender(newPage, true);
        }
    });

    renderNewsTypeTabs();
    renderBrandTabs();
    loadAndRender(1, false);
});
