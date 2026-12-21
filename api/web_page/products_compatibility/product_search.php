<?php
// ProductSearchInterfaceを読み込む
require_once './products_compatibility/product_search_interface.php';

class YearFuncProductsSearch implements ProductSearchInterface
{
    private $dbTableName;
    private $directInput;
    private $maker;
    private $model;
    private $userDateTimestamp;

    private $productToTableMap = [
        'televing' => 'televing_maker',
        'magicone_bk_un' => 'magicone_bk_un_maker',
        'magicone_bk_ha' => 'magicone_bk_ha_maker',
        'magicone_rm_un' => 'magicone_rm_un_maker',
        'magicone_rm_ha' => 'magicone_rm_ha_maker',
        'magicone_vtr_hdmi' => 'magicone_vtr_hdmi_maker',
        'camera_selector' => 'camera_selector',
        'steering_swt_ctrl' => 'steering_switch_controller',
        'dvd_cd_player' => 'dvd_cd_player',
    ];

    public function __construct($product, $directInput, $maker, $model, $year, $month)
    {
        if (!isset($this->productToTableMap[$product]) || $this->productToTableMap[$product] === '') {
            throw new \InvalidArgumentException("無効な製品名またはテーブルが未定義です: " . $product);
        }
        $this->dbTableName = $this->productToTableMap[$product];
        $this->directInput = $directInput !== null ? trim((string)$directInput) : null;
        $this->maker = $maker;
        $this->model = $model;

        if (empty($year)) {
            $this->userDateTimestamp = false;
        } else {
            if (!empty($month)) {
                $this->userDateTimestamp = strtotime("{$year}-{$month}-01");
            } else {
                $this->userDateTimestamp = strtotime("{$year}-12-01"); //yearのみ入力のケース (未入力時は12月固定)
            }
        }
    }

    /**
     * 型式検索クエリを正規化（全角→半角・大文字化・前後空白除去）
     */
    private static function normalizeQuery(string $raw): string
    {
        $half = function_exists('mb_convert_kana') ? mb_convert_kana($raw, 'as', 'UTF-8') : $raw;
        return strtoupper(trim($half));
    }

    /**
     * クエリからSQL絞り込み用の検索語候補を抽出
     * 例: "XEAM15" -> ["XEAM15"]
     *     "XEAM 15" -> ["XEAM 15", "XEAM15"]
     *     "6AA-MXPK16" -> ["6AA-MXPK16", "MXPK16"]
     */
    private static function extractSearchQueries(string $raw): array
    {
        $norm = self::normalizeQuery($raw);
        if ($norm === '') {
            return [];
        }
        $queries = [$norm];

        // 途中の半角・全角スペースを除去した形（例: "XEAM 15" -> "XEAM15"）も候補に含める
        $compact = preg_replace('/\s+/', '', $norm);
        if ($compact !== '' && $compact !== $norm) {
            $queries[] = $compact;
        }

        // 車検証の排ガス記号付き表記（例: ZAA-XEAM15, 6AA-MXPK11）のハイフン以降も候補に含める
        foreach ([$norm, $compact] as $candidate) {
            if ($candidate !== '' && strpos($candidate, '-') !== false) {
                $parts = explode('-', $candidate, 2);
                $afterHyphen = trim($parts[1] ?? '');
                if (strlen($afterHyphen) >= 3 && !in_array($afterHyphen, $queries, true)) {
                    $queries[] = $afterHyphen;
                }
            }
        }
        return array_values(array_unique($queries));
    }

    /**
     * DBの省略表記（XEAM11.15, MXPK11.13.16.18, AZSH36W,37W, RV3/4, XZU600H/W など）を
     * 個別の型式コード配列へ展開する
     */
    public static function expandModelNumbers(?string $raw): array
    {
        if ($raw === null || trim($raw) === '') {
            return [];
        }

        // リテラル \r\n / \n や実際の改行・括弧類を空白へ統一し、全角英数・記号を半角化
        $str = str_replace(['\\r\\n', '\\n', '\\r'], ' ', $raw);
        $str = function_exists('mb_convert_kana') ? mb_convert_kana($str, 'as', 'UTF-8') : $str;
        $str = strtoupper($str);
        $str = preg_replace('/[\r\n\t（）()【】「」]+/u', ' ', $str);

        // 区切り文字（空白・ピリオド・カンマ・スラッシュ・中黒・読点）を保持しながらトークン分割
        $parts = preg_split('/([.,\/・･、\s]+)/u', $str, -1, PREG_SPLIT_DELIM_CAPTURE | PREG_SPLIT_NO_EMPTY);

        $expanded = [];
        $currentPrefix = '';
        $lastCode = '';
        $lastDelim = '';

        foreach ($parts as $part) {
            if (preg_match('/^[.,\/・･、\s]+$/u', $part)) {
                $lastDelim = trim($part);
                continue;
            }

            // 型式に使われる文字（英数字・ハイフン・#）以外を除去（例: ガソリン、ディーゼル等は除外）
            $tok = preg_replace('/[^A-Z0-9\-#]/', '', $part);
            if ($tok === '') {
                continue;
            }

            if (preg_match('/^[A-Z]/', $tok)) {
                // スラッシュ直後の短い英字サフィックス（例: XZU600H/W -> XZU600W, XZU640/W -> XZU640W, XZU700/A -> XZU700A）
                if ($lastDelim === '/' && preg_match('/^[A-Z]{1,2}$/', $tok) && $lastCode !== '' && preg_match('/[0-9]/', $lastCode)) {
                    if (preg_match('/^([A-Z0-9\-]+[0-9])[A-Z]*$/', $lastCode, $m)) {
                        $code = $m[1] . $tok;
                        $expanded[] = $code;
                        $lastCode = $code;
                        $lastDelim = '';
                        continue;
                    }
                }

                // 通常の完全型式（例: XEAM11, ZCA25W, GUD, NJR88, GDH2##）
                $expanded[] = $tok;
                $lastCode = $tok;
                if (preg_match('/^([A-Z]+)[0-9#]/', $tok, $m)) {
                    $currentPrefix = $m[1];
                }
            } elseif (preg_match('/^[0-9]/', $tok)) {
                // 数字始まりの省略表記（例: .15 -> XEAM15, .10W -> ANM10W, ,37W -> AZSH37W, /4 -> RV4）
                if ($currentPrefix !== '') {
                    $code = $currentPrefix . $tok;
                    $expanded[] = $code;
                    $lastCode = $code;
                } else {
                    $expanded[] = $tok;
                    $lastCode = $tok;
                }
            }
            $lastDelim = '';
        }

        return array_values(array_unique($expanded));
    }

    /**
     * 展開済み型式群が検索クエリにマッチするか判定する
     */
    public static function matchesDirectInput(?string $modelNumber, string $rawInput): bool
    {
        if ($modelNumber === null || trim($modelNumber) === '') {
            return false;
        }
        $queries = self::extractSearchQueries($rawInput);
        if (empty($queries)) {
            return false;
        }

        $rawUpper = self::normalizeQuery(str_replace(['\\r\\n', '\\n', '\\r'], ' ', $modelNumber));
        $expandedCodes = self::expandModelNumbers($modelNumber);

        foreach ($queries as $q) {
            // 1. 原文への部分一致
            if (strpos($rawUpper, $q) !== false) {
                return true;
            }
            // 2. 展開済み個別型式への部分一致 / ワイルドカード(#)一致
            foreach ($expandedCodes as $code) {
                if (strpos($code, $q) !== false) {
                    return true;
                }
                if (strpos($code, '#') !== false) {
                    $pattern = '/^' . str_replace('\\#', '[A-Z0-9]', preg_quote($code, '/')) . '$/';
                    if (preg_match($pattern, $q)) {
                        return true;
                    }
                }
            }
        }
        return false;
    }

    public function getSql(): string
    {
        $sql = "";
        if ($this->directInput) {
            $likeTerms = $this->getSqlLikeTerms();
            $orClauses = array_fill(0, count($likeTerms), "model_number LIKE ?");
            $sql = "SELECT * FROM $this->dbTableName WHERE (" . implode(' OR ', $orClauses) . ")";
        } else {
            $sql = "SELECT * FROM $this->dbTableName WHERE maker = ? AND car_model LIKE ?";
        }

        if ($this->userDateTimestamp !== false) {
            // start_date がNULL または userDate以前
            // かつ
            // end_date がNULL または userDate以後
            $sql .= " AND (start_date IS NULL OR start_date <= ?) AND (end_date IS NULL OR end_date >= ?)";
        }

        $sql .= " ORDER BY car_model ASC, start_date DESC";

        return $sql;
    }

    private function getSqlLikeTerms(): array
    {
        $queries = self::extractSearchQueries((string)$this->directInput);
        $terms = [];
        foreach ($queries as $q) {
            $terms[] = "%{$q}%";
            // 先頭英字プレフィックス（2文字以上）でも候補を拾い、postProcess で展開一致判定する
            if (preg_match('/^([A-Z]{2,})[0-9]/', $q, $m)) {
                $terms[] = "%{$m[1]}%";
            }
        }
        if (empty($terms)) {
            $terms[] = "%{$this->directInput}%";
        }
        return array_values(array_unique($terms));
    }

    public function getParams(): array
    {
        $params = [];
        if ($this->directInput) {
            foreach ($this->getSqlLikeTerms() as $term) {
                $params[] = $term;
            }
        } else {
            $params[] = $this->maker;
            $params[] = "{$this->model}%";
        }

        if ($this->userDateTimestamp !== false) {
            $dateStr = date('Y-m-d', $this->userDateTimestamp);
            $params[] = $dateStr;
            $params[] = $dateStr;
        }

        return $params;
    }

    public function postProcess(array $data): array
    {
        if ($this->directInput) {
            $filtered = [];
            foreach ($data as $row) {
                if (self::matchesDirectInput($row['model_number'] ?? '', $this->directInput)) {
                    $filtered[] = $row;
                }
            }
            return $filtered;
        }
        return $data;
    }


}

class ProductCodeFuncSearch implements ProductSearchInterface
{
    private $dbTableName;
    private $maker;
    private $productCode;
    private $year;

    private $productToTableMap = [
        'televing' => 'televing_dealer',
        'magicone_bk_un' => 'magicone_bk_un_dealer',
        'magicone_bk_ha' => 'magicone_bk_ha_dealer',
        'magicone_rm_ha' => 'magicone_rm_ha_dealer',
        'magicone_vtr_hdmi' => 'magicone_vtr_hdmi_dealer'
    ];

    public function __construct($product, $maker, $productCode, $year = null)
    {
        if (!isset($this->productToTableMap[$product]) || $this->productToTableMap[$product] === '') {
            throw new \InvalidArgumentException("無効な製品名またはテーブルが未定義です: " . $product);
        }
        $this->dbTableName = $this->productToTableMap[$product];
        $this->maker = $maker;
        if ($productCode !== null) {
            $half = function_exists('mb_convert_kana') ? mb_convert_kana((string)$productCode, 'as', 'UTF-8') : (string)$productCode;
            $this->productCode = trim($half);
        } else {
            $this->productCode = null;
        }
        $this->year = $year;
    }

    public function getSql(): string
    {
        $conditions = [];
        if ($this->maker) {
            $conditions[] = "maker = ?";
        }
        if ($this->year && !$this->productCode) {
            $conditions[] = "year LIKE ?";
        } elseif ($this->productCode) {
            $conditions[] = "monitor_number LIKE ?";
            if ($this->year) {
                $conditions[] = "year LIKE ?";
            }
        }
        $where = count($conditions) > 0 ? ('WHERE ' . implode(' AND ', $conditions)) : '';
        return "SELECT * FROM $this->dbTableName $where ORDER BY year DESC, monitor_number ASC";
    }

    public function getParams(): array
    {
        $params = [];
        if ($this->maker) {
            $params[] = $this->maker;
        }
        if ($this->year && !$this->productCode) {
            $params[] = "%{$this->year}%";
        } elseif ($this->productCode) {
            $params[] = $this->maker ? "{$this->productCode}%" : "%{$this->productCode}%";
            if ($this->year) {
                $params[] = "%{$this->year}%";
            }
        }
        return $params;
    }

    public function postProcess(array $data): array
    {
        // ディーラーオプションの場合はフィルタリング不要
        return $data;
    }
}