/**
 * アクセスカウンター表示用スクリプト
 */
document.addEventListener('DOMContentLoaded', () => {
    const counterContainer = document.querySelector('.access-counter');
    if (!counterContainer) return;

    // 表示エリアの初期化（モダンなHTML構造へ）
    counterContainer.innerHTML = `
        <div class="counter-display">
            <div class="counter-item total">
                <span class="counter-label"></span>
                <span id="counter-total" class="counter-num">---</span>
            </div>
        </div>
    `;

    // API呼び出し（キャッシュ無効化）
    fetch('./api/web_page/counter.php?_=' + Date.now(), {
        cache: 'no-store'
    })
        .then(response => {
            if (!response.ok) throw new Error('HTTP ' + response.status);
            return response.json();
        })
        .then(data => {
            if (typeof data.total !== 'number') throw new Error('Invalid counter payload');
            document.getElementById('counter-total').textContent = data.total.toLocaleString();
        })
        .catch(error => {
            console.error('Counter error:', error);
            counterContainer.style.display = 'none'; // エラー時は非表示
        });
});
