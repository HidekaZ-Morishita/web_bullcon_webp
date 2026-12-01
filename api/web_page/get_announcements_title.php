<?php
/**
 * お知らせタイトル一覧API（後方互換エンドポイント）
 *
 * - MySQL 8.4 (announcements テーブル) にデータが存在する場合は DB から返却
 * - 未移行時は既存の html/news/announcements/*.html スキャンへ自動フォールバック
 */

header('Content-Type: application/json; charset=UTF-8');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
header('Pragma: no-cache');

if (!isset($_SERVER['HTTP_X_REQUESTED_WITH']) || strtolower($_SERVER['HTTP_X_REQUESTED_WITH']) !== 'xmlhttprequest') {
    header('HTTP/1.1 403 Forbidden');
    exit;
}

date_default_timezone_set('Asia/Tokyo');

require_once __DIR__ . '/cache_manager.php';
require_once __DIR__ . '/db.php';

$limit = isset($_GET['limit']) ? intval($_GET['limit']) : null;
$today = date('Y-m-d');
$isLocalDev = in_array($_SERVER['SERVER_NAME'] ?? '', ['localhost', '127.0.0.1'], true);
$cacheTTL = CacheManager::getTTL('announcements');

// 1. DB (announcements テーブル) 優先取得
try {
    $pdo = getDbConnection();
    $driver = getDbDriver();

    $tableExists = false;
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

    if ($tableExists && ((int)$pdo->query("SELECT COUNT(*) FROM announcements")->fetchColumn()) > 0) {
        $dbCacheKey = 'announcements_db_' . $today . '_' . ($limit ?? 'all');
        if (!$isLocalDev) {
            $cached = CacheManager::get($dbCacheKey, $cacheTTL);
            if ($cached !== false) {
                echo $cached;
                exit;
            }
        }

        $sql = "
            SELECT id, publish_date, title
            FROM announcements
            WHERE status = 'published' AND publish_date <= :today
            ORDER BY publish_date DESC, display_order DESC, id DESC
        ";
        if ($limit !== null && $limit > 0) {
            $sql .= " LIMIT :limit";
        }
        $stmt = $pdo->prepare($sql);
        $stmt->bindValue(':today', $today, PDO::PARAM_STR);
        if ($limit !== null && $limit > 0) {
            $stmt->bindValue(':limit', $limit, PDO::PARAM_INT);
        }
        $stmt->execute();

        $outList = [];
        foreach ($stmt->fetchAll() as $row) {
            $dateStr = $row['publish_date'] ?? '';
            if (preg_match('/^(\d{4})-(\d{1,2})-(\d{1,2})/', $dateStr, $m)) {
                $dateStr = sprintf('%d年%d月%d日', (int)$m[1], (int)$m[2], (int)$m[3]);
            }
            $outList[] = [
                'id'    => (int)$row['id'],
                'title' => $row['title'],
                'url'   => '/html/news/announcement_detail.html?id=' . (int)$row['id'],
                'date'  => $dateStr,
            ];
        }

        $jsonOutput = json_encode($outList, JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT);
        if (!$isLocalDev) {
            CacheManager::set($dbCacheKey, $jsonOutput, $cacheTTL);
        }
        echo $jsonOutput;
        exit;
    }
} catch (Throwable $dbErr) {
    error_log('get_announcements_title.php DB fallback: ' . $dbErr->getMessage());
}

// 2. フォールバック: 既存 HTML ファイルスキャン
$directory = '../../html/news/announcements/';
$directoryMtime = 0;
$fileCount = 0;
if (is_dir($directory)) {
    $files = glob($directory . '*.html');
    $fileCount = count($files);
    foreach ($files as $file) {
        $mtime = filemtime($file);
        if ($mtime > $directoryMtime) {
            $directoryMtime = $mtime;
        }
    }
}

$cacheKey = 'announcements_' . ($limit ?? 'all') . '_' . $fileCount . '_' . $directoryMtime;
if (!$isLocalDev) {
    $cachedData = CacheManager::get($cacheKey, $cacheTTL);
    if ($cachedData !== false) {
        echo $cachedData;
        exit;
    }
}

$files = is_dir($directory) ? glob($directory . '*.html') : [];
$announcements = [];
foreach ($files ?: [] as $file) {
    $content = @file_get_contents($file, false, null, 0, 4096);
    if ($content && preg_match('/<title>(.*?)<\/title>/is', $content, $matches)) {
        $title = trim($matches[1]);
        $date = null;
        $sortTimestamp = 0;

        if (preg_match('/<p class="announcement-date">(.*?)<\/p>/is', $content, $date_matches)) {
            $date = trim(str_replace('公開日：', '', strip_tags($date_matches[1])));
            if (preg_match('/(\d{4})年(\d{1,2})月(\d{1,2})日/u', $date, $dMatches)) {
                $sortTimestamp = mktime(0, 0, 0, (int)$dMatches[2], (int)$dMatches[3], (int)$dMatches[1]);
            } else {
                $sortTimestamp = strtotime($date) ?: 0;
            }
        }

        $url = '/html/news/announcements/' . basename($file);
        $announcements[] = [
            'title'    => $title,
            'url'      => $url,
            'date'     => $date,
            '_sort_ts' => $sortTimestamp,
        ];
    }
}

usort($announcements, fn($a, $b) => $b['_sort_ts'] - $a['_sort_ts']);
if ($limit !== null && $limit > 0) {
    $announcements = array_slice($announcements, 0, $limit);
}
foreach ($announcements as &$item) {
    unset($item['_sort_ts']);
}
unset($item);

$jsonOutput = json_encode($announcements, JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT);
if (!$isLocalDev) {
    CacheManager::set($cacheKey, $jsonOutput, $cacheTTL);
}
echo $jsonOutput;
