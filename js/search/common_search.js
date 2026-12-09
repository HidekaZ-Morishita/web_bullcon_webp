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

export function setupSearch(options) {
    const { tabId, dataPath, filterLogic, onDataLoaded, isManualSearch = false } = options;
    const tabContent = document.getElementById(tabId);
    const form = tabContent.querySelector('.search-form');
    const input = tabContent.querySelector(isManualSearch ? '#manual-search-input' : '#site-search-input');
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

    const performSearch = (query) => {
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
                performSearch(term);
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

        results.forEach(item => {
            const li = document.createElement('li');
            if (isManualSearch) {
                if (item.manual_url && item.manual_url.trim() !== '') {
                    const link = document.createElement('a');
                    link.target = '_blank';
                    const absoluteUrl = new URL(item.manual_url, window.location.href).href;
                    link.href = item.manual_url;
                    link.innerHTML = `
<div class="result-product-name">${item.product_name}</div>
<div class="result-title">${item.product_code}　<img src="../../images/common/pdf_icon.webp"></div>
<div class="result-url">${absoluteUrl}</div>
`;
                    li.appendChild(link);
                } else {
                    li.classList.add('no-link');
                    const content = document.createElement('div');
                    content.className = 'result-item-content';
                    content.innerHTML = `
<div class="result-product-name">${item.product_name}</div>
<div class="result-title">${item.product_code}</div>
<div class="result-url">該当製品の取扱説明書は公開されていません。</div>
`;
                    li.appendChild(content);
                }
            } else {
                const link = document.createElement('a');
                link.target = '_blank';
                const absoluteUrl = new URL(item.url, window.location.href).href;
                link.href = item.url;
                link.innerHTML = `
<div class="result-title">${item.title}</div>
<!-- <div class="result-description">${item.description}</div> -->
<div class="result-url">${absoluteUrl}</div>
`;
                li.appendChild(link);
            }
            resultsList.appendChild(li);
        });
    };

    form.addEventListener('submit', (event) => {
        event.preventDefault();
        const query = input.value.trim();
        if (query) {
            performSearch(query);
        }
    });
}