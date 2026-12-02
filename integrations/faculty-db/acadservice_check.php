<?php
/**
 * acadservice_check.php — ไฟล์ตรวจสอบชั่วคราว ใช้หาสาเหตุที่ acadservice_export.php ใช้ไม่ได้
 * วางไว้โฟลเดอร์เดียวกับ acadservice_export.php — ใช้เสร็จแล้วลบทิ้งได้
 *
 * ตอบ HTTP 200 เสมอ (nginx ของคณะเอาหน้า 500 ของตัวเองมาแทน ทำให้มองไม่เห็นข้อความ error)
 *   ไม่มี key → บอกแค่ว่าไฟล์ทำงาน + เวอร์ชัน PHP
 *   มี key    → ลองโหลด conndb.php แล้วรายงานผลการเชื่อมต่อ DB (ไม่แสดงรหัสผ่าน)
 *
 * เขียนแบบ PHP 5.3+ ล้วน เพื่อให้ทำงานได้แม้ PHP รุ่นเก่ามาก
 */

define('CHECK_API_KEY', 'CHANGE_ME');

error_reporting(E_ALL);
ini_set('display_errors', '0');
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

$GLOBALS['__check'] = array('fileRuns' => true, 'php' => PHP_VERSION, 'stage' => 'start');

function check_output()
{
    $out = $GLOBALS['__check'];
    $err = error_get_last();
    if ($err && in_array($err['type'], array(E_ERROR, E_PARSE, E_CORE_ERROR, E_COMPILE_ERROR), true)) {
        // ตัด stack trace ทิ้ง — PHP รุ่นเก่าแสดงรหัสผ่าน DB ใน argument ของ stack trace
        $msg = preg_replace('/\s*Stack trace:.*$/s', '', $err['message']);
        $out['fatalError'] = $msg . ' @ ' . basename($err['file']) . ':' . $err['line'];
    }
    while (ob_get_level() > 0) {
        $buf = ob_get_clean();
        if ($buf !== false && trim($buf) !== '') {
            $out['conndbPrinted'] = mb_substr_safe(trim($buf), 300);
        }
    }
    if (!headers_sent()) {
        header('Content-Type: application/json; charset=utf-8', true, 200);
    }
    echo json_encode($out);
}

function mb_substr_safe($s, $n)
{
    return function_exists('mb_substr') ? mb_substr($s, 0, $n, 'UTF-8') : substr($s, 0, $n);
}

register_shutdown_function('check_output');

$given = isset($_SERVER['HTTP_X_API_KEY']) ? (string) $_SERVER['HTTP_X_API_KEY'] : '';
if (CHECK_API_KEY === 'CHANGE_ME' || $given === '' || $given !== CHECK_API_KEY) {
    $GLOBALS['__check']['stage'] = 'no-key (ส่ง header X-API-Key เพื่อดูรายละเอียด DB)';
    exit;
}

$c = &$GLOBALS['__check'];
$c['dir'] = basename(__DIR__);
$c['mysqliLoaded'] = extension_loaded('mysqli');
$c['exportFileHere'] = is_file(__DIR__ . '/acadservice_export.php');

$candidates = array(__DIR__ . '/conndb.php', dirname(__DIR__) . '/conndb.php');
$c['conndbHere'] = is_file($candidates[0]);
$c['conndbParent'] = is_file($candidates[1]);

$conndb = null;
foreach ($candidates as $p) {
    if (is_file($p)) { $conndb = $p; break; }
}
if ($conndb === null) {
    $c['stage'] = 'conndb.php not found';
    exit;
}
$c['conndbUsed'] = ($conndb === $candidates[0]) ? 'same folder' : 'parent folder';

$c['stage'] = 'loading conndb.php';
// PHP 8.1+ โยน exception เมื่อต่อ DB ไม่ได้ — ปิดไว้ให้ทำงานแบบ PHP รุ่นเก่า แล้วเช็คเองข้างล่าง
if (function_exists('mysqli_report')) {
    mysqli_report(MYSQLI_REPORT_OFF);
}
$before = array_keys(get_defined_vars());
ob_start();
try {
    require $conndb;
} catch (Exception $e) {
    $c['stage'] = 'conndb.php threw exception';
    $c['exception'] = get_class($e) . ': ' . $e->getMessage();
    exit;
}
$c['stage'] = 'conndb.php loaded';

// ตัวแปรที่ conndb.php สร้าง (บอกแค่ชื่อและชนิด ไม่บอกค่า)
$newVars = array();
foreach (get_defined_vars() as $k => $v) {
    if (!in_array($k, $before, true) && $k !== 'before') {
        $newVars[$k] = is_object($v) ? get_class($v) : gettype($v);
    }
}
$c['varsFromConndb'] = $newVars;

if (!isset($conn)) {
    $c['stage'] = 'no $conn variable';
    exit;
}
if (!($conn instanceof mysqli)) {
    $c['stage'] = '$conn is not mysqli';
    $c['connType'] = is_object($conn) ? get_class($conn) : gettype($conn);
    exit;
}
if ($conn->connect_errno) {
    $c['stage'] = 'mysqli connect error';
    $c['connectErrno'] = $conn->connect_errno;
    $c['connectError'] = $conn->connect_error;
    exit;
}

$c['stage'] = 'querying';
$r = @$conn->query('SELECT COUNT(*) AS n FROM STAFF');
if ($r === false) {
    $c['stage'] = 'query failed';
    $c['queryError'] = $conn->error;
    exit;
}
$row = $r->fetch_assoc();
$c['staffRows'] = (int) $row['n'];
$c['stage'] = 'OK';
