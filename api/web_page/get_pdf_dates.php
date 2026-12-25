<?php
/**
 * 製品適合表 PDF の最終更新日を一括返却する API
 * （ローカル PHP ビルトインサーバーでも確実に更新日を返し、ブラウザからの大量 HEAD 通信を削減）
 */
header('Content-Type: application/json; charset=UTF-8');
require_once __DIR__ . '/security_check.php';
header('Access-Control-Allow-Methods: GET');

date_default_timezone_set('Asia/Tokyo');

$jsonPath = realpath(__DIR__ . '/../../html/match_accessory/match_pdf.json');
$baseDir  = realpath(__DIR__ . '/../../html/match_accessory');
$pdfRoot  = realpath(__DIR__ . '/../../pdf');

if ($jsonPath === false || $baseDir === false || $pdfRoot === false) {
    echo json_encode(['success' => false, 'dates' => []], JSON_UNESCAPED_UNICODE);
    exit;
}

$raw = @file_get_contents($jsonPath);
$data = $raw !== false ? json_decode($raw, true) : null;
if (!is_array($data)) {
    echo json_encode(['success' => false, 'dates' => []], JSON_UNESCAPED_UNICODE);
    exit;
}

$dates = [];
$pdfRootPrefix = rtrim(str_replace('\\', '/', $pdfRoot), '/') . '/';

foreach ($data as $item) {
    if (!isset($item['rows']) || !is_array($item['rows'])) {
        continue;
    }
    foreach ($item['rows'] as $row) {
        if (!isset($row['links']) || !is_array($row['links'])) {
            continue;
        }
        foreach ($row['links'] as $linkVal) {
            if (!is_array($linkVal) || empty($linkVal['pdf'])) {
                continue;
            }
            $relUrl = (string)$linkVal['pdf'];
            if ($relUrl === '-' || $relUrl === '動作未確認' || isset($dates[$relUrl])) {
                continue;
            }
            $resolved = realpath($baseDir . '/' . $relUrl);
            if ($resolved !== false && is_file($resolved)) {
                $normResolved = str_replace('\\', '/', $resolved);
                if (strpos($normResolved, $pdfRootPrefix) === 0) {
                    $mtime = @filemtime($resolved);
                    if ($mtime !== false) {
                        $dates[$relUrl] = date('Y.m.d', $mtime);
                    }
                }
            }
        }
    }
}

echo json_encode([
    'success' => true,
    'dates'   => $dates,
], JSON_UNESCAPED_UNICODE);
