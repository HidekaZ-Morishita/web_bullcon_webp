// search/site-search.js

import {
    setupSearch,
    normalizeString,
    executeSearchWithFallback,
    buildProductMetaMap,
    resolveProductMeta
} from './common_search.js?v=20261209_03';

document.addEventListener('DOMContentLoaded', () => {
    let productMetaMap = null;
    let searchInputRef = null;
    let performSearchRef = null;

    // 製品サムネイル・短文説明の対応表を products_data.json から並列読み込み
    fetch('../products/products_data.json')
        .then(res => (res.ok ? res.json() : null))
        .then(productsData => {
            if (!productsData) return;
            productMetaMap = buildProductMetaMap(productsData);
            // 既に初期クエリ等で結果描画済みだった場合はサムネイル・説明付きで再描画
            const listEl = document.getElementById('site-search-results-list');
            if (performSearchRef && searchInputRef && searchInputRef.value.trim() && listEl && listEl.children.length > 0) {
                performSearchRef(searchInputRef.value);
            }
        })
        .catch(err => {
            console.warn('製品メタデータの読み込みをスキップしました:', err);
        });

    setupSearch({
        tabId: 'site-search',
        dataPath: './search_data.json',
        filterLogic: (query, searchData) => {
            return executeSearchWithFallback(query, (keywords) => {
                const filtered = searchData.filter(item => {
                    const title = normalizeString(item.title);
                    const kws = normalizeString(item.keywords);
                    const desc = normalizeString(item.description);

                    // すべてのキーワードがどこか（タイトル、キーワード、ディスクリプション）に含まれているか
                    return keywords.every(word =>
                        title.includes(word) || kws.includes(word) || desc.includes(word)
                    );
                });

                filtered.sort((a, b) => {
                    const aTitle = normalizeString(a.title);
                    const bTitle = normalizeString(b.title);
                    const aAllTitle = keywords.every(word => aTitle.includes(word)) ? 2 : (keywords.some(word => aTitle.includes(word)) ? 1 : 0);
                    const bAllTitle = keywords.every(word => bTitle.includes(word)) ? 2 : (keywords.some(word => bTitle.includes(word)) ? 1 : 0);
                    return bAllTitle - aAllTitle;
                });

                return filtered.map(item => {
                    const meta = resolveProductMeta(item.url, productMetaMap);
                    return {
                        ...item,
                        image_path: item.image_path || meta.image_path,
                        short_description: item.short_description || meta.short_description
                    };
                });
            });
        },
        onDataLoaded: (searchData, searchInput, performSearch) => {
            searchInputRef = searchInput;
            performSearchRef = performSearch;
        }
    });
});