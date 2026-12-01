// load_products_news_on_top.js
// トップページ用 製品新着情報（最新10件をAPIから軽量取得＋既存JSONフォールバック）
import { renderProductNewsItem, parseNewsDate } from './news_renderer.js';

const TOP_NEWS_API_URL = './api/web_page/get_product_news.php?mode=top&limit=10';
const FALLBACK_JSON_FILES = [
    './html/news/products_news/av_accessory_news_data.json',
    './html/news/products_news/car_accessory_news_data.json'
];

document.addEventListener('DOMContentLoaded', async () => {
    const productsList = document.getElementById('products-list');
    if (!productsList) {
        console.error('必要なDOM要素が見つかりませんでした。products-list が存在するか確認してください。');
        return;
    }

    function renderItems(items) {
        productsList.innerHTML = '';
        if (!items || items.length === 0) {
            productsList.innerHTML = '<li class="product-item">該当する製品情報は見つかりませんでした。</li>';
            return;
        }
        items.forEach(item => {
            productsList.appendChild(renderProductNewsItem(item, { layout: 'top' }));
        });
    }

    // 1. MySQL API から最新10件を軽量取得
    try {
        const res = await fetch(TOP_NEWS_API_URL, {
            cache: 'no-store',
            headers: { 'X-Requested-With': 'XMLHttpRequest' }
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (!data || !data.success || !Array.isArray(data.items)) {
            throw new Error('Invalid API response');
        }
        renderItems(data.items);
        return;
    } catch (apiError) {
        console.warn('トップ新着API取得に失敗したため、既存JSONフォールバックを使用します:', apiError);
    }

    // 2. フォールバック: 既存JSONファイル
    try {
        const dataArray = await Promise.all(
            FALLBACK_JSON_FILES.map(file => fetch(file).then(r => {
                if (!r.ok) throw new Error(r.statusText);
                return r.json();
            }))
        );
        const merged = [].concat(...dataArray).sort((a, b) => {
            const da = parseNewsDate(a) || new Date(0);
            const db = parseNewsDate(b) || new Date(0);
            return db - da;
        });
        renderItems(merged.slice(0, 10));
    } catch (error) {
        console.error('製品情報の読み込みに失敗しました:', error);
        productsList.innerHTML = '<li class="product-item">製品情報を読み込めませんでした。</li>';
    }
});
