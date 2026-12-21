<?php
/**
 * 最新車種一覧（現行＋1世代前）適合取得 API
 *
 * パラメータ (GET):
 *   product : 製品キー (televing, magicone_bk_un, ...)
 *   option  : 'maker' (MOP) | 'dealer' (DOP)
 *   maker   : メーカー名 (例: トヨタ)
 *   range   : 'current' (現行のみ) [デフォルト]
 *           | '5y'      (現行＋1世代前・直近5年)
 *           | '7y'      (現行＋1世代前・直近7年)
 *           | 'all'     (廃版車も含める・各車種の最新end)
 *           | 'full'    (全世代すべて・各行に _is_current / _is_latest_ended を付与)
 */

header('Content-Type: application/json; charset=UTF-8');
require_once __DIR__ . '/security_check.php';
header('Access-Control-Allow-Methods: GET');

date_default_timezone_set('Asia/Tokyo');

require_once __DIR__ . '/cache_manager.php';
require_once __DIR__ . '/db.php';

$makerTableMap = [
    'televing'          => 'televing_maker',
    'magicone_bk_un'    => 'magicone_bk_un_maker',
    'magicone_bk_ha'    => 'magicone_bk_ha_maker',
    'magicone_rm_un'    => 'magicone_rm_un_maker',
    'magicone_rm_ha'    => 'magicone_rm_ha_maker',
    'magicone_vtr_hdmi' => 'magicone_vtr_hdmi_maker',
    'camera_selector'   => 'camera_selector',
    'steering_swt_ctrl' => 'steering_switch_controller',
    'dvd_cd_player'     => 'dvd_cd_player',
];

$dealerTableMap = [
    'televing'          => 'televing_dealer',
    'magicone_bk_un'    => 'magicone_bk_un_dealer',
    'magicone_bk_ha'    => 'magicone_bk_ha_dealer',
    'magicone_rm_ha'    => 'magicone_rm_ha_dealer',
    'magicone_vtr_hdmi' => 'magicone_vtr_hdmi_dealer',
];

$product = trim((string)($_GET['product'] ?? ''));
$option  = trim((string)($_GET['option'] ?? 'maker'));
$maker   = trim((string)($_GET['maker'] ?? ''));
$model   = trim((string)($_GET['model'] ?? ''));
$year    = trim((string)($_GET['year'] ?? ''));
$range   = trim((string)($_GET['range'] ?? 'current'));

if (!in_array($option, ['maker', 'dealer'], true)) {
    http_response_code(400);
    echo json_encode(['success' => false, 'error' => '無効なオプションタイプです。'], JSON_UNESCAPED_UNICODE);
    exit;
}

if (!in_array($range, ['current', '5y', '7y', 'all', 'full'], true)) {
    $range = 'current';
}

$tableMap = ($option === 'dealer') ? $dealerTableMap : $makerTableMap;
if ($product === '' || !isset($tableMap[$product])) {
    http_response_code(400);
    echo json_encode(['success' => false, 'error' => '指定された製品は対応していません。'], JSON_UNESCAPED_UNICODE);
    exit;
}

if ($maker === '') {
    http_response_code(400);
    echo json_encode(['success' => false, 'error' => 'メーカーを指定してください。'], JSON_UNESCAPED_UNICODE);
    exit;
}

$tableName = $tableMap[$product];
$today = date('Y-m-d');
$isLocalDev = (php_sapi_name() === 'cli-server' || in_array($_SERVER['SERVER_NAME'] ?? '', ['localhost', '127.0.0.1'], true));
$cacheKey = 'compatibility_latest_' . md5(json_encode([$product, $option, $maker, $model, $year, $range, $today]));
$cacheTTL = CacheManager::getTTL('compatibility');

if (!$isLocalDev) {
    $cached = CacheManager::get($cacheKey, $cacheTTL);
    if ($cached !== false) {
        echo $cached;
        exit;
    }
}

try {
    $pdo = getDbConnection();
} catch (PDOException $e) {
    http_response_code(500);
    error_log('get_latest_compatibility.php DB error: ' . $e->getMessage());
    echo json_encode(['success' => false, 'error' => 'サーバーエラーが発生しました。'], JSON_UNESCAPED_UNICODE);
    exit;
}

/**
 * 車名の改行・空白ゆらぎを吸収して正規化キーを作る
 */
function normalizeCarModelKey(?string $carModel): string {
    if ($carModel === null) {
        return '';
    }
    $cleaned = str_replace(['\\r\\n', '\\n', '\\r'], '', $carModel);
    return preg_replace('/[\r\n\s　]+/u', '', trim($cleaned));
}

/**
 * ディーラーオプションの year 文字列から4桁西暦を抽出
 */
function extractDealerYear(?string $yearStr): ?int {
    if ($yearStr === null || $yearStr === '') {
        return null;
    }
    if (preg_match('/(19\d{2}|20\d{2})/', $yearStr, $m)) {
        return (int)$m[1];
    }
    return null;
}

try {
    $currentYear = (int)date('Y');
    $cutoffDate5y = date('Y-m-d', strtotime('-5 years'));
    $cutoffDate = null;
    $cutoffYear = null;

    if ($range === '5y') {
        $cutoffDate = $cutoffDate5y;
        $cutoffYear = $currentYear - 5;
    } elseif ($range === '7y') {
        $cutoffDate = date('Y-m-d', strtotime('-7 years'));
        $cutoffYear = $currentYear - 7;
    }

    $items = [];

    if ($option === 'maker') {
        $sql = "SELECT * FROM {$tableName} WHERE maker = ? AND car_model IS NOT NULL AND TRIM(car_model) != ''";
        $sqlParams = [$maker];

        if ($model !== '') {
            $sql .= " AND car_model LIKE ?";
            $sqlParams[] = $model . '%';
        }
        if ($range === 'current') {
            $sql .= " AND (end_date IS NULL OR TRIM(end_date) = '')";
        }
        $sql .= " ORDER BY car_model ASC, start_date DESC";

        $stmt = $pdo->prepare($sql);
        $stmt->execute($sqlParams);
        $allRows = $stmt->fetchAll();

        // 車種（正規化名）ごとにグルーピング
        $normalizedFilterModel = ($model !== '') ? normalizeCarModelKey($model) : '';
        $byCar = [];
        foreach ($allRows as $row) {
            $carKey = normalizeCarModelKey($row['car_model'] ?? '');
            if ($carKey === '') {
                continue;
            }
            if ($normalizedFilterModel !== '' && !str_starts_with($carKey, $normalizedFilterModel)) {
                continue;
            }
            $byCar[$carKey][] = $row;
        }

        // 車種名順にソート
        ksort($byCar, SORT_STRING);

        foreach ($byCar as $carKey => $carRows) {
            // 同一車種内で end_date が入っている行のうち一番新しい end_date を特定
            $latestEndDate = null;
            foreach ($carRows as $row) {
                $ed = trim((string)($row['end_date'] ?? ''));
                if ($ed !== '' && ($latestEndDate === null || $ed > $latestEndDate)) {
                    $latestEndDate = $ed;
                }
            }

            $selected = [];
            foreach ($carRows as $row) {
                $ed = trim((string)($row['end_date'] ?? ''));

                // 現行: 厳密に end_date が空(NULL)の行のみ
                // 1世代前: その車種の最新 end_date かつ直近5年以内の行
                $isCurrent = ($ed === '');
                $isLatestEnded = ($latestEndDate !== null && $ed === $latestEndDate);
                $isPrevGen = ($isLatestEnded && $ed >= $cutoffDate5y);

                $row['_is_current'] = $isCurrent;
                $row['_is_prev_gen'] = $isPrevGen;
                $row['_is_latest_ended'] = $isLatestEnded;

                if ($range === 'full') {
                    $selected[] = $row;
                } elseif ($range === 'current') {
                    if ($isCurrent) {
                        $selected[] = $row;
                    }
                } elseif ($range === 'all') {
                    if ($isCurrent || $isLatestEnded) {
                        $selected[] = $row;
                    }
                } else {
                    // '5y' | '7y'
                    if ($isCurrent || ($isLatestEnded && $cutoffDate !== null && $ed >= $cutoffDate)) {
                        $selected[] = $row;
                    }
                }
            }

            // 同一車種内は「現行」を先頭に、次に「1世代前」、その中は start_date 降順で並べる
            usort($selected, function ($a, $b) {
                $aRank = !empty($a['_is_current']) ? 0 : (!empty($a['_is_prev_gen']) ? 1 : 2);
                $bRank = !empty($b['_is_current']) ? 0 : (!empty($b['_is_prev_gen']) ? 1 : 2);
                if ($aRank !== $bRank) {
                    return $aRank - $bRank;
                }
                return strcmp((string)($b['start_date'] ?? ''), (string)($a['start_date'] ?? ''));
            });

            foreach ($selected as $row) {
                $items[] = $row;
            }
        }
    } else {
        // ディーラーオプション (DOP)
        $filterYearInt = ($year !== '' && preg_match('/^(19\d{2}|20\d{2})$/', $year)) ? (int)$year : null;
        $sql = "SELECT * FROM {$tableName} WHERE maker = ? AND monitor_number IS NOT NULL AND TRIM(monitor_number) != ''";
        $sqlParams = [$maker];
        if ($filterYearInt !== null) {
            $sql .= " AND year LIKE ?";
            $sqlParams[] = '%' . $filterYearInt . '%';
        }
        $sql .= " ORDER BY year DESC, monitor_number ASC";

        $stmt = $pdo->prepare($sql);
        $stmt->execute($sqlParams);
        $allRows = $stmt->fetchAll();

        $maxYear = null;
        foreach ($allRows as $row) {
            $y = extractDealerYear($row['year'] ?? null);
            if ($y !== null && ($maxYear === null || $y > $maxYear)) {
                $maxYear = $y;
            }
        }

        foreach ($allRows as $row) {
            $y = extractDealerYear($row['year'] ?? null);
            $row['_dealer_year'] = $y;
            $row['_is_current'] = ($maxYear !== null && $y === $maxYear);

            if ($filterYearInt !== null) {
                if ($y === $filterYearInt) {
                    $items[] = $row;
                }
            } elseif ($range === 'full' || $range === 'all') {
                $items[] = $row;
            } elseif ($range === 'current') {
                if ($maxYear !== null && $y === $maxYear) {
                    $items[] = $row;
                }
            } else {
                if ($y !== null && $cutoffYear !== null && $y >= $cutoffYear) {
                    $items[] = $row;
                }
            }
        }

        // 年降順（年なし特殊表記は末尾）、同一内はモニター型番昇順
        usort($items, function ($a, $b) {
            $ay = extractDealerYear($a['year'] ?? null) ?? 0;
            $by = extractDealerYear($b['year'] ?? null) ?? 0;
            if ($ay !== $by) {
                return $by - $ay;
            }
            return strcmp((string)($a['monitor_number'] ?? ''), (string)($b['monitor_number'] ?? ''));
        });
    }

    $output = json_encode([
        'success'     => true,
        'product'     => $product,
        'option'      => $option,
        'maker'       => $maker,
        'model'       => $model,
        'year'        => $year,
        'range'       => $range,
        'cutoff_year' => $cutoffYear,
        'total_count' => count($items),
        'items'       => $items,
    ], JSON_UNESCAPED_UNICODE);

    if (!$isLocalDev) {
        CacheManager::set($cacheKey, $output, $cacheTTL);
    }

    echo $output;
} catch (Throwable $e) {
    http_response_code(500);
    error_log('get_latest_compatibility.php error: ' . $e->getMessage());
    echo json_encode(['success' => false, 'error' => 'データ取得中にエラーが発生しました。'], JSON_UNESCAPED_UNICODE);
    exit;
}
