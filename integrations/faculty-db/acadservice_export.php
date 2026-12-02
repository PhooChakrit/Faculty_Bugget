<?php
/**
 * acadservice_export.php — วางไฟล์นี้ไว้บนเซิร์ฟเวอร์คณะ
 * (โฟลเดอร์เดียวกับ conndb.php หรือโฟลเดอร์ย่อยถัดลงไปหนึ่งชั้น)
 *
 * ระบบโครงการบริการวิชาการ (www.acadservice.sc.chula.ac.th) จะเรียกไฟล์นี้เดือนละครั้ง
 * เพื่อคัดลอกบุคลากรทุกคนในตาราง STAFF ไปเก็บไว้ เฉพาะ 6 ฟิลด์:
 *   รหัสพนักงาน, ชื่อ, นามสกุล, อีเมล, ประเภท (UserType), ภาควิชา (AFF_name จาก AFF_DEPT + AFFILIATION)
 * ไฟล์นี้อ่านอย่างเดียว ไม่เขียนลงฐานข้อมูล
 *
 * รองรับ PHP 5.6 ขึ้นไป (ไม่ใช้ syntax ของ PHP 7)
 *
 * Request:
 *   GET https://<host>/<path>/acadservice_export.php
 *   Header: X-API-Key: <key ที่ตกลงกัน>
 *
 * Response (JSON, UTF-8):
 *   { "success": true, "generatedAt": "...", "count": 123,
 *     "staff": [ { "STAFF_id": "...", "STAFF_fName": "...", "STAFF_lName": "...",
 *                  "STAFF_email": "...", "UserType": 1, "AFF_name": "..." }, ... ] }
 *
 * การตั้งค่า:
 *   - API key: ตั้ง environment variable ACADSERVICE_EXPORT_API_KEY (แนะนำ) หรือแก้ FALLBACK_API_KEY
 *   - ALLOWED_IPS: ใส่ IP ของเซิร์ฟเวอร์ acadservice ถ้าต้องการจำกัด
 */

define('FALLBACK_API_KEY', 'CHANGE_ME');

// เช่น array('203.0.113.10') — เว้นว่าง = ไม่จำกัด IP
$ALLOWED_IPS = array();

// เฉพาะคอลัมน์ที่ต้องใช้ (int = แปลงเป็นตัวเลข) — ไม่ส่งข้อมูลส่วนตัวอื่น
$STAFF_COLUMNS = array(
    'STAFF_id'    => 'string', // รหัสพนักงาน
    'STAFF_fName' => 'string', // ชื่อ
    'STAFF_lName' => 'string', // นามสกุล
    'STAFF_email' => 'string', // อีเมล
    'UserType'    => 'int',    // 0 = ไม่มีสถานะ, 1 = อาจารย์, 2 = เจ้าหน้าที่
);

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

function respond($status, $body)
{
    http_response_code($status);
    $json = json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PARTIAL_OUTPUT_ON_ERROR);
    if ($json === false) {
        http_response_code(500);
        $json = '{"success":false,"error":"JSON encode failed"}';
    }
    echo $json;
    exit;
}

function safe_equals($a, $b)
{
    if (function_exists('hash_equals')) {
        return hash_equals($a, $b);
    }
    if (strlen($a) !== strlen($b)) {
        return false;
    }
    $diff = 0;
    for ($i = 0; $i < strlen($a); $i++) {
        $diff |= ord($a[$i]) ^ ord($b[$i]);
    }
    return $diff === 0;
}

$method = isset($_SERVER['REQUEST_METHOD']) ? $_SERVER['REQUEST_METHOD'] : '';
if ($method !== 'GET') {
    respond(405, array('success' => false, 'error' => 'Method not allowed'));
}

$remoteIp = isset($_SERVER['REMOTE_ADDR']) ? $_SERVER['REMOTE_ADDR'] : '';
if (count($ALLOWED_IPS) > 0 && !in_array($remoteIp, $ALLOWED_IPS, true)) {
    respond(403, array('success' => false, 'error' => 'Forbidden'));
}

$expectedKey = getenv('ACADSERVICE_EXPORT_API_KEY');
if (!$expectedKey) {
    $expectedKey = FALLBACK_API_KEY;
}
if ($expectedKey === '' || $expectedKey === 'CHANGE_ME') {
    respond(500, array('success' => false, 'error' => 'API key is not configured'));
}

$givenKey = isset($_SERVER['HTTP_X_API_KEY']) ? (string) $_SERVER['HTTP_X_API_KEY'] : '';
if (!safe_equals($expectedKey, $givenKey)) {
    respond(401, array('success' => false, 'error' => 'Unauthorized'));
}

// หา conndb.php ในโฟลเดอร์เดียวกันก่อน แล้วค่อยหาในโฟลเดอร์แม่
$conndb = null;
foreach (array(__DIR__ . '/conndb.php', dirname(__DIR__) . '/conndb.php') as $candidate) {
    if (is_file($candidate)) {
        $conndb = $candidate;
        break;
    }
}
if ($conndb === null) {
    respond(500, array('success' => false, 'error' => 'conndb.php not found'));
}

// conndb.php ต้องสร้างตัวแปร $conn (mysqli) เหมือนที่ WelcomeSci.php ใช้
// ใช้ output buffer กันกรณี conndb.php echo อะไรออกมา แล้วทำให้ JSON เสีย
ob_start();
require $conndb;
ob_end_clean();

if (!isset($conn) || !($conn instanceof mysqli)) {
    respond(500, array('success' => false, 'error' => 'Database connection failed'));
}

function export_staff($conn, $columns)
{
    // ตาราง STAFF เป็น utf8 — ถ้า MySQL ไม่รองรับ utf8mb4 ให้ใช้ utf8
    if (!$conn->set_charset('utf8mb4')) {
        $conn->set_charset('utf8');
    }

    $cols = array();
    foreach (array_keys($columns) as $c) {
        $cols[] = 's.`' . $c . '`';
    }

    // สังกัดหาจาก AFF_DEPT แบบเดียวกับ WelcomeSci.php:
    //   DEPT_id <= 15 จับคู่ด้วย DEPT_id อย่างเดียว, นอกนั้นจับคู่ DEPT_id + sDEPT_id
    $sql = "
        SELECT " . implode(', ', $cols) . ", a.AFF_name AS AFF_name
        FROM STAFF s
        LEFT JOIN AFF_DEPT d
            ON d.DEPT_id = s.DEPT_id
           AND (s.DEPT_id <= 15 OR d.sDEPT_id = s.sDEPT_id)
        LEFT JOIN AFFILIATION a
            ON a.AFF_id = d.AFF_id
        ORDER BY s.STAFF_id
    ";

    $result = $conn->query($sql);
    if ($result === false) {
        throw new Exception('Query failed: ' . $conn->error);
    }

    $staff = array();
    while ($row = $result->fetch_assoc()) {
        $id = trim((string) $row['STAFF_id']);
        // DEPT_id <= 15 อาจจับได้หลายแถวใน AFF_DEPT — เก็บแถวแรก เหมือนหน้าเดิม
        if ($id === '' || isset($staff[$id])) {
            continue;
        }
        $out = array();
        foreach ($columns as $col => $type) {
            $out[$col] = $type === 'int' ? (int) $row[$col] : (string) $row[$col];
        }
        $out['STAFF_id'] = $id;
        $out['AFF_name'] = $row['AFF_name'];
        $staff[$id] = $out;
    }
    $result->free();

    return array_values($staff);
}

try {
    $staff = export_staff($conn, $STAFF_COLUMNS);
    respond(200, array(
        'success'     => true,
        'generatedAt' => date('c'),
        'count'       => count($staff),
        'staff'       => $staff,
    ));
} catch (Exception $e) {
    error_log('acadservice_export.php: ' . $e->getMessage());
    respond(500, array('success' => false, 'error' => 'Internal error'));
}
