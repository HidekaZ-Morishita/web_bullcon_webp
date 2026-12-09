// search/site-search.js

import { setupSearch, normalizeString, executeSearchWithFallback } from './common_search.js?v=20261209';

document.addEventListener('DOMContentLoaded', () => {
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

                return filtered.sort((a, b) => {
                    const aTitle = normalizeString(a.title);
                    const bTitle = normalizeString(b.title);
                    const aAllTitle = keywords.every(word => aTitle.includes(word)) ? 2 : (keywords.some(word => aTitle.includes(word)) ? 1 : 0);
                    const bAllTitle = keywords.every(word => bTitle.includes(word)) ? 2 : (keywords.some(word => bTitle.includes(word)) ? 1 : 0);
                    return bAllTitle - aAllTitle;
                });
            });
        },
        onDataLoaded: () => {
            // サイト内検索ではオートコンプリートは不要
        }
    });
});