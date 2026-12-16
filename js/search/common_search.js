export function normalizeString(str) {
    if (!str) return '';
    return String(str).replace(/[！-～]/g, function(s) {
        return String.fromCharCode(s.charCodeAt(0) - 0xFEE0);
    }).replace(/　/g, ' ')
      .replace(/[ー‐‑‒–—―−-]/g, '')
      .toLowerCase();
}

const STOP_PARTICLES = new Set(['の', 'を', 'に', 'が', 'で', 'と', 'は', 'へ', 'も', 'や', 'な']);
const ASCII_CODE_ONLY_RE = /^[A-Za-z0-9\-‐‑‒–—―−_./]+$/;
const SCRIPT_CHUNK_RE = /[A-Za-z0-9\-_.]+|[ァ-ヶー]+|[一-龥々]+|[ぁ-ん]+/g;

function toHalfWidthBasic(str) {
    if (!str) return '';
    return String(str)
        .replace(/[！-～]/g, s => String.fromCharCode(s.charCodeAt(0) - 0xFEE0))
        .replace(/　/g, ' ')
        .trim();
}

/**
 * スペースなしの日本語複合語を自然な単語へ自動分割する（フォールバック検索用）
 * ・BG-E25 / AV-C65 のような英数字・記号のみの品番は誤ヒット防止のため分割しない
 * ・長音符「ー」を保持したまま Intl.Segmenter / 文字種境界で分割する
 */
export function segmentJapaneseQuery(rawQuery) {
    const basic = toHalfWidthBasic(rawQuery);
    if (!basic) return [];

    const rawTokens = basic.split(/\s+/).filter(Boolean);
    const result = [];
    const hasSegmenter = typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function';
    const segmenter = hasSegmenter ? new Intl.Segmenter('ja', { granularity: 'word' }) : null;

    for (const token of rawTokens) {
        if (ASCII_CODE_ONLY_RE.test(token)) {
            result.push(token);
            continue;
        }

        let pieces = [];
        if (segmenter) {
            for (const seg of segmenter.segment(token)) {
                if (seg.isWordLike) {
                    pieces.push(seg.segment);
                }
            }
        }

        if (pieces.length <= 1) {
            const chunks = token.match(SCRIPT_CHUNK_RE);
            if (chunks && chunks.length > 1) {
                pieces = chunks;
            } else if (pieces.length === 0) {
                pieces = [token];
            }
        }

        for (const p of pieces) {
            if (p.length === 1 && STOP_PARTICLES.has(p)) continue;
            if (normalizeString(p).length === 0) continue;
            result.push(p);
        }
    }

    const seen = new Set();
    return result.filter(term => {
        const norm = normalizeString(term);
        if (!norm || seen.has(norm)) return false;
        seen.add(norm);
        return true;
    });
}

/**
 * 2段階検索ヘルパー（第1段階: 通常AND検索 → 0件時のみ自動分割AND検索＆単体候補抽出）
 * @param {string} rawQuery - ユーザー入力の検索クエリ
 * @param {(normalizedKeywords: string[]) => Array} runSearchFn - 正規化済みキーワード配列で検索を実行する関数
 */
export function executeSearchWithFallback(rawQuery, runSearchFn) {
    const trimmed = String(rawQuery || '').trim();
    const directKeywords = normalizeString(trimmed).split(/\s+/).filter(k => k.length > 0);
    if (directKeywords.length === 0) {
        return {
            results: [],
            query: trimmed,
            usedFallbackSplit: false,
            splitTerms: [],
            suggestions: []
        };
    }

    // 第1段階：そのまま（スペース区切り）でAND検索
    const directResults = runSearchFn(directKeywords);
    if (directResults.length > 0) {
        return {
            results: directResults,
            query: trimmed,
            usedFallbackSplit: false,
            splitTerms: [],
            suggestions: []
        };
    }

    // 第2段階：0件だった場合のみ、日本語複合語を自動分割してAND再検索
    const splitTerms = segmentJapaneseQuery(trimmed);
    const splitNormalized = splitTerms.map(t => normalizeString(t)).filter(Boolean);
    const isDifferentFromDirect =
        splitNormalized.length > 1 &&
        splitNormalized.join('\0') !== directKeywords.join('\0');

    if (isDifferentFromDirect) {
        const fallbackResults = runSearchFn(splitNormalized);
        if (fallbackResults.length > 0) {
            return {
                results: fallbackResults,
                query: trimmed,
                usedFallbackSplit: true,
                splitTerms,
                suggestions: []
            };
        }
    }

    // それでも0件の場合：分割できた単語（またはスペース区切り語）ごとに単体ヒットする候補を抽出
    const candidateTerms = splitTerms.length > 1
        ? splitTerms
        : toHalfWidthBasic(trimmed).split(/\s+/).filter(Boolean);

    const suggestions = [];
    if (candidateTerms.length > 1) {
        const seen = new Set();
        for (const term of candidateTerms) {
            const norm = normalizeString(term);
            if (!norm || seen.has(norm)) continue;
            seen.add(norm);
            const hits = runSearchFn([norm]);
            if (hits.length > 0) {
                suggestions.push({ term, count: hits.length });
            }
        }
    }

    return {
        results: [],
        query: trimmed,
        usedFallbackSplit: false,
        splitTerms: isDifferentFromDirect ? splitTerms : [],
        suggestions
    };
}

function normalizeUrlKey(url) {
    if (!url) return '';
    return String(url).replace(/\\/g, '/').split('?')[0].split('#')[0].toLowerCase().trim();
}

function getDirPath(urlPath) {
    const idx = urlPath.lastIndexOf('/');
    return idx > 0 ? urlPath.slice(0, idx + 1) : '';
}

/**
 * products_data.json から URL -> { image_path, short_description } のマップを構築する
 */
export function buildProductMetaMap(productsData) {
    const exactMap = new Map();
    const dirMap = new Map();
    const categories = productsData && productsData.products_data && Array.isArray(productsData.products_data.categories)
        ? productsData.products_data.categories
        : [];

    categories.forEach(category => {
        const products = Array.isArray(category.products) ? category.products : [];
        products.forEach(product => {
            const img = product.image_path || '';
            const desc = product.short_description || '';
            if (!img && !desc) return;

            const mainKey = normalizeUrlKey(product.main_page && product.main_page.url);
            if (mainKey) {
                if (!exactMap.has(mainKey)) exactMap.set(mainKey, { image_path: img, short_description: desc, isMain: true });
                const dir = getDirPath(mainKey);
                if (dir && dir.split('/').filter(Boolean).length >= 4 && !dirMap.has(dir)) {
                    dirMap.set(dir, { image_path: img, short_description: '' });
                }
            }

            const subPages = Array.isArray(product.sub_pages) ? product.sub_pages : [];
            subPages.forEach(sp => {
                const subKey = normalizeUrlKey(sp.url);
                if (subKey) {
                    if (!exactMap.has(subKey)) exactMap.set(subKey, { image_path: img, short_description: '', isMain: false });
                    const sdir = getDirPath(subKey);
                    if (sdir && sdir.split('/').filter(Boolean).length >= 4 && !dirMap.has(sdir)) {
                        dirMap.set(sdir, { image_path: img, short_description: '' });
                    }
                }
            });
        });
    });

    return { exactMap, dirMap };
}

export function buildProductImageMap(productsData) {
    return buildProductMetaMap(productsData);
}

/**
 * ページURLに対応する製品メタ情報（画像パス・短文説明）を解決する
 */
export function resolveProductMeta(url, metaMap) {
    if (!url || !metaMap) return { image_path: '', short_description: '' };
    const key = normalizeUrlKey(url);
    if (!key.startsWith('/html/products/') || key === '/html/products/products.html' || key.startsWith('/html/products/old_manual/')) {
        return { image_path: '', short_description: '' };
    }
    if (metaMap.exactMap.has(key)) {
        return metaMap.exactMap.get(key);
    }
    const dir = getDirPath(key);
    if (dir && metaMap.dirMap.has(dir)) {
        return metaMap.dirMap.get(dir);
    }
    const parentDir = dir ? getDirPath(dir.slice(0, -1)) : '';
    if (parentDir && parentDir.split('/').filter(Boolean).length >= 4 && metaMap.dirMap.has(parentDir)) {
        return metaMap.dirMap.get(parentDir);
    }
    return { image_path: '', short_description: '' };
}

export function resolveProductImage(url, imageMap) {
    return resolveProductMeta(url, imageMap).image_path;
}

const PAGE_ICON_DEFS = {
    announcement: {
        label: 'お知らせ',
        svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11v2a1 1 0 0 0 1 1h2l4 4V6L6 10H4a1 1 0 0 0-1 1z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/></svg>'
    },
    news: {
        label: '新着情報',
        svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h13a1 1 0 0 1 1 1v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5z"/><path d="M18 9h2a1 1 0 0 1 1 1v8a2 2 0 0 1-2 2h-1"/><line x1="8" y1="9" x2="14" y2="9"/><line x1="8" y1="13" x2="14" y2="13"/><line x1="8" y1="17" x2="11" y2="17"/></svg>'
    },
    match: {
        label: '適合情報',
        svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 14l1.5-4.5A2 2 0 0 1 8.4 8h7.2a2 2 0 0 1 1.9 1.5L19 14"/><rect x="3" y="14" width="18" height="5" rx="1.5"/><circle cx="7.5" cy="19" r="1.5"/><circle cx="16.5" cy="19" r="1.5"/></svg>'
    },
    company: {
        label: '会社情報',
        svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="3" width="12" height="18" rx="1"/><path d="M16 9h4v12h-4"/><line x1="8" y1="7" x2="8.01" y2="7"/><line x1="12" y1="7" x2="12.01" y2="7"/><line x1="8" y1="11" x2="8.01" y2="11"/><line x1="12" y1="11" x2="12.01" y2="11"/><line x1="8" y1="15" x2="8.01" y2="15"/><line x1="12" y1="15" x2="12.01" y2="15"/></svg>'
    },
    recruit: {
        label: '採用情報',
        svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2"/><circle cx="10" cy="7" r="4"/><path d="M21 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>'
    },
    contact: {
        label: 'お問合せ',
        svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><polyline points="3 7 12 13 21 7"/></svg>'
    },
    policy: {
        label: '規約・法規',
        svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6l7-3z"/><polyline points="9 12 11 14 15 10"/></svg>'
    },
    manual: {
        label: '説明書',
        svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/><line x1="8" y1="7" x2="16" y2="7"/><line x1="8" y1="11" x2="14" y2="11"/></svg>'
    },
    sitemap: {
        label: 'サイトマップ',
        svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="3" width="6" height="4" rx="1"/><rect x="2" y="17" width="6" height="4" rx="1"/><rect x="9" y="17" width="6" height="4" rx="1"/><rect x="16" y="17" width="6" height="4" rx="1"/><path d="M12 7v5M5 17v-5h14v5"/></svg>'
    },
    product: {
        label: '製品情報',
        svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>'
    },
    page: {
        label: 'ページ',
        svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>'
    }
};

function getPageIconDef(url, isManualSearch = false) {
    if (isManualSearch) return PAGE_ICON_DEFS.manual;
    const key = normalizeUrlKey(url);
    if (key.includes('/news/announcement')) return PAGE_ICON_DEFS.announcement;
    if (key.includes('/news/products_news')) return PAGE_ICON_DEFS.news;
    if (key.includes('/match_accessory/')) return PAGE_ICON_DEFS.match;
    if (key.includes('/company/')) return PAGE_ICON_DEFS.company;
    if (key.includes('/recruit/')) return PAGE_ICON_DEFS.recruit;
    if (key.includes('/contact/')) return PAGE_ICON_DEFS.contact;
    if (key.includes('/privacy_policy/') || key.includes('/tsuhan/')) return PAGE_ICON_DEFS.policy;
    if (key.includes('/site_map/')) return PAGE_ICON_DEFS.sitemap;
    if (key.includes('/old_manual/')) return PAGE_ICON_DEFS.manual;
    if (key.includes('/products/')) return PAGE_ICON_DEFS.product;
    return PAGE_ICON_DEFS.page;
}

const SNIPPET_SKIP_RE = /^(?:[―─\-=＝・●○■□※\s]+|販売価格.*|（?税抜価格.*|（?税込）?.*|[￥¥][0-9０-９,，．.\s～〜\-円()（）税込抜]+|JANコード.*|ＪＡＮコード.*|（必須）|1\.上記ドメイン.*|※外部サイト.*|車種別適合表はコチラ|お使いのブラウザ.*|拝啓|敬具|公開日[:：].*|\d{4}年\d{1,2}月\d{1,2}日(?:最終)?更新|≪ご注意≫|＜ご注意＞|仕様|タイプ[）)]?)$/i;

/**
 * 検索結果に表示する1行説明文（スニペット）を生成する
 */
export function buildResultSnippet(item) {
    if (!item) return '';
    if (item.short_description && item.short_description.trim()) {
        return item.short_description.trim();
    }
    if (item.description && item.description.trim()) {
        return item.description.trim();
    }
    const rawKeywords = String(item.keywords || '').trim();
    if (!rawKeywords) return '';

    const normalizedTitle = normalizeString(item.title || '');
    const chunks = rawKeywords
        .split(/\s*,\s*/)
        .map(s => s.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim())
        .filter(Boolean);

    const useful = [];
    for (const chunk of chunks) {
        if (SNIPPET_SKIP_RE.test(chunk)) continue;
        // タイトルそのままの重複は避ける
        const normChunk = normalizeString(chunk);
        if (normChunk && normalizedTitle && normalizedTitle.startsWith(normChunk) && chunk.length < 24) {
            continue;
        }
        useful.push(chunk);
    }

    if (useful.length === 0) {
        return chunks.slice(0, 4).join(' / ');
    }

    // 説明文らしいフレーズ（ひらがなを含む14文字以上の文）があればそれを先頭優先
    const sentenceIdx = useful.findIndex(c => c.length >= 14 && /[ぁ-ん]/.test(c));
    if (sentenceIdx > 0) {
        const picked = [useful[sentenceIdx], ...useful.slice(sentenceIdx + 1, sentenceIdx + 3)];
        return picked.join(' ');
    }

    return useful.slice(0, 4).join(' / ');
}

export function setupSearch(options) {
    const { tabId, dataPath, filterLogic, onDataLoaded, isManualSearch = false } = options;
    const tabContent = document.getElementById(tabId);
    const form = tabContent.querySelector('.search-form');
    const input = tabContent.querySelector(isManualSearch ? '#manual-search-input' : '#site-search-input');
    const resultsSection = tabContent.querySelector('.site-search-results-section, .manual-search-results-section');
    const resultsList = tabContent.querySelector('.results-list');
    const resultsTitle = tabContent.querySelector('.results-title-h3');
    const fallbackNotice = tabContent.querySelector('.search-fallback-notice');
    const noResultsMessage = tabContent.querySelector('.no-results');
    const noResultsQueryEl = noResultsMessage ? noResultsMessage.querySelector('.no-results-query') : null;
    const suggestionsContainer = tabContent.querySelector('.search-suggestions');
    const urlParams = new URLSearchParams(window.location.search);
    const initialQuery = urlParams.get('q');
    if (initialQuery && !isManualSearch) {
        input.value = initialQuery;
    }
    let searchData = null;
    fetch(dataPath)
        .then(response => {
            if (!response.ok) {
                throw new Error('Network response was not ok');
            }
            return response.json();
        })
        .then(data => {
            searchData = data;
            console.log(`LOG: Data loaded for ${tabId}.`);
            onDataLoaded(searchData, input, performSearch);
            if (initialQuery) {
                performSearch(initialQuery);
            }
        })
        .catch(error => {
            console.error(`Error loading data for ${tabId}:`, error);
        });

    const scrollToResults = () => {
        if (!resultsSection) return;
        requestAnimationFrame(() => {
            const headerHeight = document.querySelector('.header')?.offsetHeight || 80;
            const targetTop = resultsSection.getBoundingClientRect().top + window.scrollY - headerHeight - 16;
            window.scrollTo({
                top: Math.max(0, targetTop),
                behavior: 'smooth'
            });
        });
    };

    const performSearch = (query, shouldScroll = false) => {
        if (!searchData) {
            return;
        }
        const trimmedQuery = String(query || '').trim();
        const outcome = filterLogic(trimmedQuery, searchData);
        if (Array.isArray(outcome)) {
            displayResults({
                results: outcome,
                query: trimmedQuery,
                usedFallbackSplit: false,
                splitTerms: [],
                suggestions: []
            });
        } else {
            displayResults(outcome);
        }
        if (shouldScroll) {
            scrollToResults();
        }
    };

    const renderFallbackNotice = (query, splitTerms, count) => {
        if (!fallbackNotice) return;
        fallbackNotice.textContent = '';
        fallbackNotice.style.display = 'block';

        const qStrong = document.createElement('strong');
        qStrong.textContent = `「${query}」`;
        fallbackNotice.appendChild(qStrong);
        fallbackNotice.appendChild(document.createTextNode('に完全一致する結果がなかったため、'));

        splitTerms.forEach(term => {
            const chip = document.createElement('span');
            chip.className = 'search-split-badge';
            chip.textContent = term;
            fallbackNotice.appendChild(chip);
        });

        fallbackNotice.appendChild(document.createTextNode(` に分けて検索した結果（${count}件）を表示しています。`));
    };

    const renderSuggestions = (suggestions) => {
        if (!suggestionsContainer) return;
        suggestionsContainer.textContent = '';
        if (!suggestions || suggestions.length === 0) {
            suggestionsContainer.style.display = 'none';
            return;
        }
        suggestionsContainer.style.display = 'block';

        const label = document.createElement('div');
        label.className = 'search-suggestions-label';
        label.textContent = '単語ごとに検索してみる：';
        suggestionsContainer.appendChild(label);

        const chipList = document.createElement('div');
        chipList.className = 'search-suggestions-list';

        suggestions.forEach(({ term, count }) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'search-suggestion-chip';
            btn.textContent = `${term}（${count}件）`;
            btn.addEventListener('click', () => {
                input.value = term;
                performSearch(term, true);
            });
            chipList.appendChild(btn);
        });

        suggestionsContainer.appendChild(chipList);
    };

    const displayResults = (outcome) => {
        const { results = [], query = '', usedFallbackSplit = false, splitTerms = [], suggestions = [] } = outcome;
        resultsList.innerHTML = '';

        if (resultsTitle) {
            resultsTitle.textContent = query
                ? `「${query}」の検索結果（${results.length}件）`
                : '検索結果';
        }

        if (fallbackNotice) {
            fallbackNotice.style.display = 'none';
            fallbackNotice.textContent = '';
        }
        if (noResultsMessage) {
            noResultsMessage.style.display = 'none';
        }
        if (suggestionsContainer) {
            suggestionsContainer.style.display = 'none';
            suggestionsContainer.textContent = '';
        }

        if (results.length === 0) {
            if (noResultsQueryEl) {
                noResultsQueryEl.textContent = query ? `「${query}」に` : '';
            }
            if (noResultsMessage) {
                noResultsMessage.style.display = 'block';
            }
            renderSuggestions(suggestions);
            return;
        }

        if (usedFallbackSplit && splitTerms.length > 1) {
            renderFallbackNotice(query, splitTerms, results.length);
        }

        const fillIconThumb = (thumbWrap, url) => {
            const iconDef = getPageIconDef(url, isManualSearch);
            thumbWrap.classList.add('is-icon');
            thumbWrap.innerHTML = `<span class="result-thumb-svg" aria-hidden="true">${iconDef.svg}</span><span class="result-thumb-label">${iconDef.label}</span>`;
        };

        const createThumbElement = (imagePath, altText, url) => {
            const thumbWrap = document.createElement('div');
            thumbWrap.className = 'result-thumb';
            if (imagePath) {
                const img = document.createElement('img');
                img.src = imagePath;
                img.alt = altText || '';
                img.loading = 'lazy';
                img.onerror = () => {
                    thumbWrap.innerHTML = '';
                    fillIconThumb(thumbWrap, url);
                };
                thumbWrap.appendChild(img);
            } else {
                fillIconThumb(thumbWrap, url);
            }
            return thumbWrap;
        };

        const appendSnippetEl = (container, item) => {
            const snippet = buildResultSnippet(item);
            if (!snippet) return;
            const el = document.createElement('div');
            el.className = 'result-snippet';
            el.textContent = snippet;
            container.appendChild(el);
        };

        results.forEach(item => {
            const li = document.createElement('li');
            if (isManualSearch) {
                const thumb = createThumbElement(item.image_path, item.product_name || item.product_code, item.url);
                if (item.manual_url && item.manual_url.trim() !== '') {
                    const link = document.createElement('a');
                    link.className = 'result-row has-thumb';
                    link.target = '_blank';
                    const absoluteUrl = new URL(item.manual_url, window.location.href).href;
                    link.href = item.manual_url;
                    link.appendChild(thumb);
                    const body = document.createElement('div');
                    body.className = 'result-body';
                    body.innerHTML = `
<div class="result-product-name">${item.product_name}</div>
<div class="result-title">${item.product_code}　<img src="../../images/common/pdf_icon.webp"></div>
`;
                    appendSnippetEl(body, item);
                    const urlDiv = document.createElement('div');
                    urlDiv.className = 'result-url';
                    urlDiv.textContent = absoluteUrl;
                    body.appendChild(urlDiv);
                    link.appendChild(body);
                    li.appendChild(link);
                } else {
                    li.classList.add('no-link');
                    const content = document.createElement('div');
                    content.className = 'result-item-content result-row has-thumb';
                    content.appendChild(thumb);
                    const body = document.createElement('div');
                    body.className = 'result-body';
                    body.innerHTML = `
<div class="result-product-name">${item.product_name}</div>
<div class="result-title">${item.product_code}</div>
`;
                    appendSnippetEl(body, item);
                    const urlDiv = document.createElement('div');
                    urlDiv.className = 'result-url';
                    urlDiv.textContent = '該当製品の取扱説明書は公開されていません。';
                    body.appendChild(urlDiv);
                    content.appendChild(body);
                    li.appendChild(content);
                }
            } else {
                const thumb = createThumbElement(item.image_path, item.title, item.url);
                const link = document.createElement('a');
                link.className = 'result-row has-thumb';
                link.target = '_blank';
                const absoluteUrl = new URL(item.url, window.location.href).href;
                link.href = item.url;
                link.appendChild(thumb);
                const body = document.createElement('div');
                body.className = 'result-body';
                const titleDiv = document.createElement('div');
                titleDiv.className = 'result-title';
                titleDiv.textContent = item.title || '';
                body.appendChild(titleDiv);
                appendSnippetEl(body, item);
                const urlDiv = document.createElement('div');
                urlDiv.className = 'result-url';
                urlDiv.textContent = absoluteUrl;
                body.appendChild(urlDiv);
                link.appendChild(body);
                li.appendChild(link);
            }
            resultsList.appendChild(li);
        });
    };

    form.addEventListener('submit', (event) => {
        event.preventDefault();
        const query = input.value.trim();
        if (query) {
            performSearch(query, true);
        }
    });
}