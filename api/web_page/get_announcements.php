<?php
/**
 * お知らせ 公開取得API (一覧・詳細)
 *
 * - MySQL 8.4 (web_page.announcements) から公開済み記事を取得してJSON返却
 * - status = 'published' かつ publish_date <= 当日(JST) のみ公開（公開予約・下書きを自動除外）
 * - ?action=list&limit=5 : 一覧取得（トップページ / お知らせ一覧ページ用）
 * - ?action=detail&id=123 : 1件詳細取得（共通詳細ページ announcement_detail.html 用）
 * - announcements テーブル未作成・空の場合は既存HTMLスキャンへ自動フォールバック（無停止移行）
 */

header('Content-Type: application/json; charset=UTF-8');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
header('Pragma: no-cache');
require_once __DIR__ . '/security_check.php';
header('Access-Control-Allow-Methods: GET');

date_default_timezone_set('Asia/Tokyo');

require_once __DIR__ . '/cache_manager.php';
require_once __DIR__ . '/db.php';

$action = isset($_GET['action']) ? strtolower(trim($_GET['action'])) : 'list';
$limit  = isset($_GET['limit']) ? (int)$_GET['limit'] : 0;
$id     = isset($_GET['id']) ? (int)$_GET['id'] : 0;
$today  = date('Y-m-d');

$isLocalDev = in_array($_SERVER['SERVER_NAME'] ?? '', ['localhost', '127.0.0.1'], true);
$cacheTTL = CacheManager::getTTL('announcements');

if ($action === 'detail') {
    $cacheKey = 'announcements_detail_' . $today . '_' . $id;
} else {
    $cacheKey = 'announcements_list_' . $today . '_' . ($limit > 0 ? $limit : 'all');
}

if (!$isLocalDev) {
    $cached = CacheManager::get($cacheKey, $cacheTTL);
    if ($cached !== false) {
        echo $cached;
        exit;
    }
}

function formatAnnJpDate(?string $ymd): string {
    if (!$ymd) return '';
    if (preg_match('/^(\d{4})-(\d{1,2})-(\d{1,2})/', $ymd, $m)) {
        return sprintf('%d年%d月%d日', (int)$m[1], (int)$m[2], (int)$m[3]);
    }
    return $ymd;
}

/**
 * 未移行時の既存HTMLファイルフォールバック（一覧のみ）
 */
function loadLegacyHtmlList(int $limit): array {
    $directory = __DIR__ . '/../../html/news/announcements/';
    $files = is_dir($directory) ? glob($directory . '*.html') : [];
    $items = [];
    $docRoot = realpath($_SERVER['DOCUMENT_ROOT'] ?? '');

    foreach ($files ?: [] as $file) {
        $content = @file_get_contents($file, false, null, 0, 4096);
        if (!$content) continue;
        if (preg_match('/<title>(.*?)<\/title>/is', $content, $m)) {
            $title = trim(html_entity_decode($m[1], ENT_QUOTES, 'UTF-8'));
            $date = '';
            $ymd = '1970-01-01';
            if (preg_match('/<p class="announcement-date">(.*?)<\/p>/is', $content, $dm)) {
                $date = trim(str_replace('公開日：', '', strip_tags($dm[1])));
                if (preg_match('/(\d{4})年(\d{1,2})月(\d{1,2})日/u', $date, $d2)) {
                    $ymd = sprintf('%04d-%02d-%02d', (int)$d2[1], (int)$d2[2], (int)$d2[3]);
                }
            }
            $url = '/html/news/announcements/' . basename($file);
            $items[] = [
                'id'           => 0,
                'title'        => $title,
                'date'         => $date,
                'publish_date' => $ymd,
                'category'     => '一般',
                'url'          => $url,
            ];
        }
    }

    usort($items, fn($a, $b) => strcmp($b['publish_date'], $a['publish_date']));
    if ($limit > 0) {
        $items = array_slice($items, 0, $limit);
    }
    return $items;
}

try {
    $pdo = getDbConnection();
    $driver = getDbDriver();

    $tableExists = false;
    try {
        if ($driver === 'mysql') {
            $chk = $pdo->query("SELECT table_name FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'announcements'");
            $tableExists = (bool)($chk && $chk->fetchColumn());
        } elseif ($driver === 'sqlite') {
            $chk = $pdo->query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'announcements'");
            $tableExists = (bool)($chk && $chk->fetchColumn());
        } else {
            $chk = $pdo->query("SELECT to_regclass('announcements')");
            $tableExists = (bool)($chk && $chk->fetchColumn());
        }
    } catch (Throwable $e) {
        $tableExists = false;
    }

    $hasDbRows = false;
    if ($tableExists) {
        $hasDbRows = ((int)$pdo->query("SELECT COUNT(*) FROM announcements")->fetchColumn()) > 0;
    }

    if ($action === 'detail') {
        if ($id <= 0 || !$hasDbRows) {
            http_response_code(404);
            echo json_encode(['success' => false, 'error' => 'お知らせが見つかりませんでした。'], JSON_UNESCAPED_UNICODE);
            exit;
        }

        $stmt = $pdo->prepare("
            SELECT id, publish_date, title, category, body_json
            FROM announcements
            WHERE id = :id AND status = 'published' AND publish_date <= :today
            LIMIT 1
        ");
        $stmt->execute([':id' => $id, ':today' => $today]);
        $row = $stmt->fetch();

        if (!$row) {
            http_response_code(404);
            echo json_encode(['success' => false, 'error' => '指定されたお知らせは存在しないか、非公開です。'], JSON_UNESCAPED_UNICODE);
            exit;
        }

        $body = json_decode($row['body_json'] ?? '[]', true);
        if (!is_array($body)) $body = [];

        $payload = [
            'success' => true,
            'source'  => 'database',
            'item'    => [
                'id'           => (int)$row['id'],
                'publish_date' => $row['publish_date'],
                'date'         => formatAnnJpDate($row['publish_date']),
                'title'        => $row['title'],
                'category'     => $row['category'] ?? '一般',
                'body'         => $body,
            ],
        ];

        $out = json_encode($payload, JSON_UNESCAPED_UNICODE);
        if (!$isLocalDev) {
            CacheManager::set($cacheKey, $out, $cacheTTL);
        }
        echo $out;
        exit;
    }

    // action === 'list'
    if (!$hasDbRows) {
        $legacy = loadLegacyHtmlList($limit);
        echo json_encode([
            'success' => true,
            'source'  => 'html_fallback',
            'items'   => $legacy,
        ], JSON_UNESCAPED_UNICODE);
        exit;
    }

    $sql = "
        SELECT id, publish_date, title, category
        FROM announcements
        WHERE status = 'published' AND publish_date <= :today
        ORDER BY publish_date DESC, display_order DESC, id DESC
    ";
    if ($limit > 0) {
        $sql .= " LIMIT :limit";
    }

    $stmt = $pdo->prepare($sql);
    $stmt->bindValue(':today', $today, PDO::PARAM_STR);
    if ($limit > 0) {
        $stmt->bindValue(':limit', $limit, PDO::PARAM_INT);
    }
    $stmt->execute();

    $items = [];
    foreach ($stmt->fetchAll() as $r) {
        $aid = (int)$r['id'];
        $items[] = [
            'id'           => $aid,
            'publish_date' => $r['publish_date'],
            'date'         => formatAnnJpDate($r['publish_date']),
            'title'        => $r['title'],
            'category'     => $r['category'] ?? '一般',
            'url'          => '/html/news/announcement_detail.html?id=' . $aid,
        ];
    }

    $payload = [
        'success' => true,
        'source'  => 'database',
        'items'   => $items,
    ];

    $out = json_encode($payload, JSON_UNESCAPED_UNICODE);
    if (!$isLocalDev) {
        CacheManager::set($cacheKey, $out, $cacheTTL);
    }
    echo $out;

} catch (Throwable $e) {
    error_log('get_announcements.php error: ' . $e->getMessage());
    if ($action === 'list') {
        $legacy = loadLegacyHtmlList($limit);
        echo json_encode([
            'success' => true,
            'source'  => 'html_fallback',
            'items'   => $legacy,
        ], JSON_UNESCAPED_UNICODE);
    } else {
        http_response_code(500);
        echo json_encode(['success' => false, 'error' => 'お知らせの読み込みに失敗しました。'], JSON_UNESCAPED_UNICODE);
    }
}
