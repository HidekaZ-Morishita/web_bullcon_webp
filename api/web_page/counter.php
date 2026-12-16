<?php
/**
 * アクセスカウンター API（排他ロック・アトミック書込・自動バックアップ復元対応）
 * トータル、本日、今週、今月、今年のアクセス数を安全に管理
 */

header('Content-Type: application/json; charset=UTF-8');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
header('Pragma: no-cache');
header('Expires: 0');

date_default_timezone_set('Asia/Tokyo');

const COUNTER_INITIAL_TOTAL = 1100422;

$json_file = __DIR__ . '/counter.json';
$bak_file  = __DIR__ . '/counter.json.bak';
$lock_file = __DIR__ . '/counter.lock';

/**
 * JSONファイルを安全に読み込み、妥当な配列であれば返す
 */
function readCounterJson(string $path): ?array {
    if (!is_file($path) || !is_readable($path)) {
        return null;
    }
    $raw = @file_get_contents($path);
    if ($raw === false || trim($raw) === '') {
        return null;
    }
    $decoded = json_decode($raw, true);
    if (!is_array($decoded) || !isset($decoded['total']) || !is_numeric($decoded['total'])) {
        return null;
    }
    $decoded['total'] = (int)$decoded['total'];
    return $decoded;
}

/**
 * クライアントの実IPを取得（Cloudflare 経由に対応）
 */
function getClientIp(): string {
    if (!empty($_SERVER['HTTP_CF_CONNECTING_IP'])) {
        return trim($_SERVER['HTTP_CF_CONNECTING_IP']);
    }
    if (!empty($_SERVER['HTTP_X_FORWARDED_FOR'])) {
        $parts = explode(',', $_SERVER['HTTP_X_FORWARDED_FOR']);
        $first = trim($parts[0]);
        if ($first !== '') {
            return $first;
        }
    }
    return $_SERVER['REMOTE_ADDR'] ?? 'unknown';
}

/**
 * 一時ファイル経由のアトミック書き込み（書き込み途中の0バイト読込を防止）
 */
function atomicWriteJson(string $targetPath, string $bakPath, array $data): bool {
    $encoded = json_encode($data, JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT);
    if ($encoded === false || $encoded === '') {
        return false;
    }

    $tmpPath = $targetPath . '.tmp.' . getmypid() . '.' . mt_rand(1000, 9999);
    $fp = @fopen($tmpPath, 'wb');
    if ($fp === false) {
        return false;
    }

    $written = fwrite($fp, $encoded);
    fflush($fp);
    fclose($fp);

    if ($written === false || $written !== strlen($encoded)) {
        @unlink($tmpPath);
        return false;
    }

    // 現在の正常ファイルを世代バックアップとして退避
    if (is_file($targetPath) && readCounterJson($targetPath) !== null) {
        @copy($targetPath, $bakPath);
    }

    // Windows環境では既存ファイル上書きrenameが失敗する場合があるためフォールバック付き
    if (@rename($tmpPath, $targetPath)) {
        return true;
    }

    // フォールバック: 直接書き戻し（lock_fileで排他中のため安全）
    $ok = @file_put_contents($targetPath, $encoded, LOCK_EX) !== false;
    @unlink($tmpPath);
    return $ok;
}

// 排他ロック取得（読込〜更新〜保存を完全に直列化）
$lockFp = @fopen($lock_file, 'c+');
if ($lockFp === false || !flock($lockFp, LOCK_EX)) {
    // ロック取得できない場合でも絶対に初期化上書きせず、読込専用で返す
    $fallback = readCounterJson($json_file) ?? readCounterJson($bak_file);
    if ($fallback !== null) {
        echo json_encode([
            'total'  => (int)$fallback['total'],
            'today'  => (int)($fallback['today'] ?? 0),
            'weekly' => (int)($fallback['weekly'] ?? 0),
        ]);
    } else {
        http_response_code(503);
        echo json_encode(['error' => 'Counter temporarily unavailable']);
    }
    if ($lockFp !== false) {
        fclose($lockFp);
    }
    exit;
}

try {
    $primaryData = readCounterJson($json_file);
    $backupData  = readCounterJson($bak_file);
    $canSave     = true;

    if ($primaryData !== null) {
        $data = $primaryData;
        // 万一バックアップの方が大きい total を持っていれば単調増加を守る
        if ($backupData !== null && $backupData['total'] > $data['total']) {
            $data['total'] = $backupData['total'];
        }
    } elseif ($backupData !== null) {
        // 本体が壊れていた場合はバックアップから自動復元
        error_log('counter.php: Recovered counter.json from counter.json.bak');
        $data = $backupData;
    } elseif (is_file($json_file) && filesize($json_file) > 0) {
        // 本体は存在するが両方破損している場合：初期値で絶対に上書きしない
        error_log('counter.php: counter.json appears corrupted and no valid backup exists; skipping write.');
        $canSave = false;
        $data = [
            'total'      => COUNTER_INITIAL_TOTAL,
            'today'      => 0,
            'weekly'     => 0,
            'monthly'    => 0,
            'yearly'     => 0,
            'last_date'  => '',
            'last_week'  => '',
            'last_month' => '',
            'last_year'  => '',
            'ips'        => [],
        ];
    } else {
        // 初回起動時のみ初期化
        $data = [
            'total'      => COUNTER_INITIAL_TOTAL,
            'today'      => 0,
            'weekly'     => 0,
            'monthly'    => 0,
            'yearly'     => 0,
            'last_date'  => '',
            'last_week'  => '',
            'last_month' => '',
            'last_year'  => '',
            'ips'        => [],
        ];
    }

    $today = date('Y-m-d');
    $week  = date('Y-W');
    $month = date('Y-m');
    $year  = date('Y');

    $ip = getClientIp();
    $ipKey = substr(hash('sha256', $today . '|' . $ip), 0, 16);

    $dirty = ($primaryData === null && $backupData !== null);

    // 各期間のリセット判定
    if (($data['last_date'] ?? '') !== $today) {
        $data['today'] = 0;
        $data['last_date'] = $today;
        $data['ips'] = [];
        $dirty = true;
    }
    if (($data['last_week'] ?? '') !== $week) {
        $data['weekly'] = 0;
        $data['last_week'] = $week;
        $dirty = true;
    }
    if (($data['last_month'] ?? '') !== $month) {
        $data['monthly'] = 0;
        $data['last_month'] = $month;
        $dirty = true;
    }
    if (($data['last_year'] ?? '') !== $year) {
        $data['yearly'] = 0;
        $data['last_year'] = $year;
        $dirty = true;
    }

    // 既存形式の生IP・ハッシュIP両方で当日重複判定
    $ips = isset($data['ips']) && is_array($data['ips']) ? $data['ips'] : [];
    if (!in_array($ipKey, $ips, true) && !in_array($ip, $ips, true)) {
        $data['total']   = (int)$data['total'] + 1;
        $data['today']   = (int)($data['today'] ?? 0) + 1;
        $data['weekly']  = (int)($data['weekly'] ?? 0) + 1;
        $data['monthly'] = (int)($data['monthly'] ?? 0) + 1;
        $data['yearly']  = (int)($data['yearly'] ?? 0) + 1;
        $ips[] = $ipKey;
        $data['ips'] = $ips;
        $dirty = true;
    }

    if ($canSave && $dirty) {
        atomicWriteJson($json_file, $bak_file, $data);
    }

    echo json_encode([
        'total'  => (int)$data['total'],
        'today'  => (int)($data['today'] ?? 0),
        'weekly' => (int)($data['weekly'] ?? 0),
    ]);
} finally {
    flock($lockFp, LOCK_UN);
    fclose($lockFp);
}
