<?php
/**
 * 製品新着情報 公開取得API
 *
 * - MySQL 8.4 (web_page.product_news) から公開済み記事を取得してJSON返却
 * - status = 'published' かつ publish_date <= 当日(JST) のみ公開（公開予約・下書きを自動除外）
 * - mode=top&limit=10 : トップページ用の軽量レスポンス（最新N件のみ）
 * - mode=list (デフォルト) : 専用ページ用の検索・種別・メーカー絞り込み・ページネーション対応
 * - product_news テーブル未作成・空の場合は既存JSONファイルへ自動フォールバック（無停止移行）
 */

header('Content-Type: application/json; charset=UTF-8');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
header('Pragma: no-cache');
require_once __DIR__ . '/security_check.php';
header('Access-Control-Allow-Methods: GET');

// 日本時間基準で公開日判定を行う
date_default_timezone_set('Asia/Tokyo');

require_once __DIR__ . '/cache_manager.php';
require_once __DIR__ . '/db.php';

// パラメータ取得
$mode   = isset($_GET['mode']) ? strtolower(trim($_GET['mode'])) : 'list';
$limit  = isset($_GET['limit']) ? (int)$_GET['limit'] : 10;
$page   = isset($_GET['page']) ? max(1, (int)$_GET['page']) : 1;
$type   = isset($_GET['type']) ? trim($_GET['type']) : 'all';
$brand  = isset($_GET['brand']) ? trim($_GET['brand']) : 'all';
$query  = isset($_GET['q']) ? trim($_GET['q']) : '';

if ($mode === 'top') {
    $limit = max(1, min(30, $limit));
    $page  = 1;
    $type  = 'all';
    $brand = 'all';
    $query = '';
} else {
    $mode  = 'list';
    $limit = max(1, min(100, $limit));
}

$today = date('Y-m-d');

// キャッシュキー（日付を含めることで未来日付の予約公開記事が0時に自動反映される）
$cacheParams = json_encode([$mode, $today, $page, $limit, $type, $brand, mb_strtolower($query, 'UTF-8')], JSON_UNESCAPED_UNICODE);
$cacheKey = 'product_news_' . $mode . '_' . $today . '_' . md5($cacheParams);
$cacheTTL = CacheManager::getTTL('product_news');

// 検索クエリが無い本番リクエストのみキャッシュ利用（ローカル開発時はdb-manager編集を即時反映）
$isLocalDev = in_array($_SERVER['SERVER_NAME'] ?? '', ['localhost', '127.0.0.1'], true);
$useCache = ($query === '' && !$isLocalDev);
if ($useCache) {
    $cached = CacheManager::get($cacheKey, $cacheTTL);
    if ($cached !== false) {
        echo $cached;
        exit;
    }
}

/**
 * YYYY-MM-DD を YYYY年M月D日 へ整形
 */
function formatJapaneseDate(?string $ymd): string {
    if (!$ymd) return '';
    if (preg_match('/^(\d{4})-(\d{1,2})-(\d{1,2})/', $ymd, $m)) {
        return sprintf('%d年%d月%d日', (int)$m[1], (int)$m[2], (int)$m[3]);
    }
    return $ymd;
}

/**
 * DB行をフロントエンド互換のJSON構造へ変換
 */
function formatNewsRow(array $row): array {
    $products = json_decode($row['products_json'] ?? '[]', true);
    if (!is_array($products)) $products = [];

    $brands = json_decode($row['brands_json'] ?? '[]', true);
    if (!is_array($brands)) $brands = [];

    $carModels = json_decode($row['car_models_json'] ?? '[]', true);
    if (!is_array($carModels)) $carModels = [];

    $body = json_decode($row['body_json'] ?? '[]', true);
    if (!is_array($body)) $body = [];

    $newsType = $row['news_type'] ?? '新製品情報';
    if ($newsType === '新商品情報' || $newsType === 'その他' || $newsType === '') {
        $newsType = '新製品情報';
    }

    return [
        'id'           => (int)$row['id'],
        'publish_date' => $row['publish_date'] ?? '',
        'date'         => formatJapaneseDate($row['publish_date'] ?? ''),
        'type'         => $newsType,
        'category'     => $row['category'] ?? 'av_accessory',
        'product'      => $products,
        'brand'        => $brands,
        'car_models'   => $carModels,
        'body'         => $body,
    ];
}

/**
 * 既存JSONファイルからのフォールバック読み込み（DB移行前の無停止対応）
 */
function loadFallbackFromJson(string $today, string $mode, int $page, int $limit, string $type, string $brand, string $query): array {
    $jsonPaths = [
        __DIR__ . '/../../html/news/products_news/av_accessory_news_data.json',
        __DIR__ . '/../../html/news/products_news/car_accessory_news_data.json',
    ];

    $all = [];
    foreach ($jsonPaths as $path) {
        if (file_exists($path)) {
            $decoded = json_decode(@file_get_contents($path), true);
            if (is_array($decoded)) {
                foreach ($decoded as $item) {
                    $dateStr = $item['date'] ?? '';
                    $ymd = '1970-01-01';
                    if (preg_match('/(\d{4})年(\d{1,2})月(\d{1,2})日/u', $dateStr, $m)) {
                        $ymd = sprintf('%04d-%02d-%02d', (int)$m[1], (int)$m[2], (int)$m[3]);
                    }
                    $newsType = $item['type'] ?? '新製品情報';
                    if (!in_array($newsType, ['新製品情報', '適合情報', '適合追加情報'], true)) {
                        $newsType = '新製品情報';
                    }
                    $brands = is_array($item['brand'] ?? null)
                        ? array_values(array_filter($item['brand'], fn($v) => $v !== ''))
                        : (!empty($item['brand']) ? [$item['brand']] : []);

                    $all[] = [
                        'id'           => 0,
                        'publish_date' => $ymd,
                        'date'         => $dateStr,
                        'type'         => $newsType,
                        'category'     => str_contains($path, 'car_accessory') ? 'car_accessory' : 'av_accessory',
                        'product'      => is_array($item['product'] ?? null) ? $item['product'] : (!empty($item['product']) ? [$item['product']] : []),
                        'brand'        => $brands,
                        'car_models'   => is_array($item['car_models'] ?? null) ? $item['car_models'] : [],
                        'body'         => is_array($item['body'] ?? null) ? $item['body'] : [],
                    ];
                }
            }
        }
    }

    // 日付降順ソート
    usort($all, fn($a, $b) => strcmp($b['publish_date'], $a['publish_date']));

    // フィルタリング
    $filtered = array_values(array_filter($all, function ($item) use ($type, $brand, $query) {
        if ($type !== 'all' && $type !== '' && $item['type'] !== $type) {
            return false;
        }
        if ($brand !== 'all' && $brand !== '') {
            if (!in_array('ALL', $item['brand'], true) && !in_array($brand, $item['brand'], true)) {
                return false;
            }
        }
        if ($query !== '') {
            $qLower = mb_strtolower($query, 'UTF-8');
            $haystack = implode(' ', [
                $item['date'],
                $item['type'],
                implode(' ', $item['product']),
                implode(' ', $item['brand']),
            ]);
            foreach ($item['car_models'] as $cm) {
                $haystack .= ' ' . ($cm['model_name'] ?? '') . ' ' . ($cm['specification'] ?? '') . ' ' . ($cm['plane_text'] ?? '') . ' ' . ($cm['plain_text'] ?? '');
            }
            foreach ($item['body'] as $b) {
                $haystack .= ' ' . strip_tags($b['content'] ?? '') . ' ' . ($b['label'] ?? '') . ' ' . ($b['part_number'] ?? '');
            }
            if (mb_strpos(mb_strtolower($haystack, 'UTF-8'), $qLower) === false) {
                return false;
            }
        }
        return true;
    }));

    $total = count($filtered);
    $totalPages = max(1, (int)ceil($total / $limit));
    $offset = ($page - 1) * $limit;
    $slice = array_slice($filtered, $offset, $limit);

    return [
        'success'     => true,
        'source'      => 'json_fallback',
        'mode'        => $mode,
        'page'        => $page,
        'limit'       => $limit,
        'total'       => $total,
        'total_pages' => $totalPages,
        'items'       => $slice,
    ];
}

try {
    $pdo = getDbConnection();
    $driver = getDbDriver();

    // product_news テーブル存在＆データ有無確認
    $tableExists = false;
    try {
        if ($driver === 'mysql') {
            $chk = $pdo->query("SELECT table_name FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'product_news'");
            $tableExists = (bool)($chk && $chk->fetchColumn());
        } elseif ($driver === 'sqlite') {
            $chk = $pdo->query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'product_news'");
            $tableExists = (bool)($chk && $chk->fetchColumn());
        } else {
            $chk = $pdo->query("SELECT to_regclass('product_news')");
            $tableExists = (bool)($chk && $chk->fetchColumn());
        }
    } catch (Throwable $e) {
        $tableExists = false;
    }

    $hasDbRows = false;
    if ($tableExists) {
        $cntAll = (int)$pdo->query("SELECT COUNT(*) FROM product_news")->fetchColumn();
        $hasDbRows = ($cntAll > 0);
    }

    if (!$hasDbRows) {
        // 未移行時は既存JSONから無停止フォールバック
        $payload = loadFallbackFromJson($today, $mode, $page, $limit, $type, $brand, $query);
        echo json_encode($payload, JSON_UNESCAPED_UNICODE);
        exit;
    }

    // 公開条件（status='published' かつ 公開日 <= 本日）
    $where = ["status = 'published'", "publish_date <= :today"];
    $params = [':today' => $today];

    if ($type !== 'all' && $type !== '') {
        if ($type === '新製品情報') {
            $where[] = "(news_type = :news_type OR news_type = '新商品情報')";
        } else {
            $where[] = "news_type = :news_type";
        }
        $params[':news_type'] = $type;
    }

    if ($brand !== 'all' && $brand !== '') {
        // JSON配列内の一致（例: "トヨタ" または "ALL"）
        $likeOp = ($driver === 'pgsql') ? 'ILIKE' : 'LIKE';
        $where[] = "(brands_json {$likeOp} :brand_exact OR brands_json {$likeOp} :brand_all)";
        $params[':brand_exact'] = '%"' . $brand . '"%';
        $params[':brand_all']   = '%"ALL"%';
    }

    if ($query !== '') {
        // スペース区切りのAND検索対応
        $terms = preg_split('/[\s　]+/u', $query, -1, PREG_SPLIT_NO_EMPTY);
        $likeOp = ($driver === 'pgsql') ? 'ILIKE' : 'LIKE';
        foreach ($terms as $idx => $term) {
            $pKey = ":q_{$idx}";
            $where[] = "search_text {$likeOp} {$pKey}";
            $params[$pKey] = '%' . $term . '%';
        }
    }

    $whereSql = implode(' AND ', $where);

    // 総件数取得
    $countStmt = $pdo->prepare("SELECT COUNT(*) FROM product_news WHERE {$whereSql}");
    $countStmt->execute($params);
    $total = (int)$countStmt->fetchColumn();
    $totalPages = max(1, (int)ceil($total / $limit));
    $offset = ($page - 1) * $limit;

    // データ取得
    $sql = "SELECT id, publish_date, news_type, category, products_json, brands_json, car_models_json, body_json
            FROM product_news
            WHERE {$whereSql}
            ORDER BY publish_date DESC, display_order DESC, id DESC
            LIMIT :limit OFFSET :offset";

    $stmt = $pdo->prepare($sql);
    foreach ($params as $k => $v) {
        $stmt->bindValue($k, $v, PDO::PARAM_STR);
    }
    $stmt->bindValue(':limit', $limit, PDO::PARAM_INT);
    $stmt->bindValue(':offset', $offset, PDO::PARAM_INT);
    $stmt->execute();

    $rows = $stmt->fetchAll();
    $items = array_map('formatNewsRow', $rows);

    $payload = [
        'success'     => true,
        'source'      => 'database',
        'mode'        => $mode,
        'page'        => $page,
        'limit'       => $limit,
        'total'       => $total,
        'total_pages' => $totalPages,
        'items'       => $items,
    ];

    $jsonOutput = json_encode($payload, JSON_UNESCAPED_UNICODE);

    if ($useCache) {
        CacheManager::set($cacheKey, $jsonOutput, $cacheTTL);
    }

    echo $jsonOutput;

} catch (Throwable $e) {
    error_log('get_product_news.php error: ' . $e->getMessage());
    // DB障害時も既存JSONにフォールバックして画面を落とさない
    try {
        $payload = loadFallbackFromJson($today, $mode, $page, $limit, $type, $brand, $query);
        $payload['fallback_reason'] = 'db_error';
        echo json_encode($payload, JSON_UNESCAPED_UNICODE);
    } catch (Throwable $e2) {
        http_response_code(500);
        echo json_encode(['success' => false, 'error' => '製品新着情報の取得に失敗しました。'], JSON_UNESCAPED_UNICODE);
    }
}
