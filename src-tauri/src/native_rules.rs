//! 由 src/shared/native.ts 的規則表產生（不要手改；改 TS 後重新產生）。
pub type Rule = (&'static str, bool, &'static str); // (正規表示式, 忽略大小寫, 原因)

pub const COMMON: &[Rule] = &[
    (r##"\brm\s+-[a-z]*r|\bdel\s+\/[sq]\b|\brmdir\s+\/s\b|\bformat\s+[a-z]:|\bmkfs\b|\bdd\s+if=|\bsudo\b"##, true, "含有刪除／格式化／提權指令"),
];

pub const R_C: &[Rule] = &[
    (r##"\b(system|popen|_popen|execl|execlp|execle|execv|execvp|execve|fork|vfork|posix_spawn|CreateProcess[AW]?|ShellExecute[AW]?|WinExec)\s*\("##, false, "啟動其他程式（system／exec／fork 等）"),
    (r##"\b(remove|unlink|rmdir|rename|chmod|chown|symlink|link|truncate|mkdir|DeleteFile[AW]?|RemoveDirectory[AW]?|MoveFile[AW]?|SetFileAttributes[AW]?)\s*\("##, false, "刪除／改名／改權限等檔案操作"),
    (r##"\b(f?open|freopen|fopen64|creat|open64|_wfopen)\s*\([^)]*["'][^"']*[wa+]"##, false, "以寫入模式開啟檔案"),
    (r##"\b(socket|connect|bind|listen|WSAStartup|getaddrinfo|gethostbyname)\s*\(|<\s*(sys\/socket|netinet|arpa\/inet|winsock2?)\b"##, false, "網路功能"),
    (r##"\b(asm|__asm__|__asm|syscall|ptrace|dlopen|LoadLibrary[AW]?)\b|<\s*windows\.h\s*>"##, false, "內嵌組語／系統呼叫／動態載入"),
    (r##"#\s*include\s*[<"][^>"]*(\.\.|\/etc|\/proc|\/sys)"##, false, "引入系統路徑"),
];

pub const R_CPP: &[Rule] = &[
    (r##"\b(system|popen|_popen|execl|execlp|execle|execv|execvp|execve|fork|vfork|posix_spawn|CreateProcess[AW]?|ShellExecute[AW]?|WinExec)\s*\("##, false, "啟動其他程式（system／exec／fork 等）"),
    (r##"\b(remove|unlink|rmdir|rename|chmod|chown|symlink|truncate|mkdir|DeleteFile[AW]?|RemoveDirectory[AW]?|MoveFile[AW]?)\s*\(|std\s*::\s*filesystem|<\s*filesystem\s*>|\bremove_all\b"##, false, "刪除／改名／檔案系統操作"),
    (r##"\bofstream\b|\bfstream\b|\b(f?open|freopen|creat)\s*\([^)]*["'][^"']*[wa+]"##, false, "寫入檔案"),
    (r##"\b(socket|connect|bind|listen|WSAStartup|getaddrinfo)\s*\(|<\s*(sys\/socket|netinet|arpa\/inet|winsock2?)\b|\basio\b"##, false, "網路功能"),
    (r##"\b(asm|__asm__|__asm|syscall|ptrace|dlopen|LoadLibrary[AW]?)\b|<\s*windows\.h\s*>"##, false, "內嵌組語／系統呼叫／動態載入"),
    (r##"#\s*include\s*[<"][^>"]*(\.\.|\/etc|\/proc|\/sys)"##, false, "引入系統路徑"),
];

pub const R_RUST: &[Rule] = &[
    (r##"std\s*::\s*process|\bCommand\s*::\s*new\b"##, false, "啟動其他程式（std::process）"),
    (r##"std\s*::\s*fs\b|\bFile\s*::\s*(create|options|open)\b|\bOpenOptions\b|remove_(file|dir)|\bfs\s*::\s*(write|remove|rename|copy|create_dir)"##, false, "檔案系統操作"),
    (r##"std\s*::\s*net\b|\bTcp(Stream|Listener)\b|\bUdpSocket\b|\breqwest\b|\btokio\s*::\s*net\b"##, false, "網路功能"),
    (r##"\bunsafe\b|\bextern\s*(\"C\")?\s*\{|\basm!|\bglobal_asm!|#\s*\[\s*link|include!\s*\(|include_(str|bytes)!\s*\("##, false, "unsafe／外部連結／內嵌組語／include"),
    (r##"std\s*::\s*env\s*::\s*(set_var|remove_var|set_current_dir)"##, false, "修改環境／工作目錄"),
];

pub const R_GO: &[Rule] = &[
    (r##""os\/exec"|"syscall"|"unsafe"|"plugin"|"net(\/http)?"|"os\/signal"|import\s+"C"|#\s*cgo"##, false, "引入 exec／syscall／unsafe／net／cgo 等套件"),
    (r##"\bos\s*\.\s*(Remove|RemoveAll|Rename|Create|OpenFile|WriteFile|Mkdir|MkdirAll|Chmod|Chown|Chdir|Symlink|Truncate|Setenv|Exit)\s*\(|\bioutil\s*\.\s*WriteFile|\bos\s*\.\s*O_(WRONLY|RDWR|CREATE|APPEND|TRUNC)"##, false, "檔案寫入／刪除／改權限"),
    (r##"\/\/go:(linkname|embed|generate)"##, false, "編譯指示（linkname／embed／generate）"),
];

pub const R_JAVA: &[Rule] = &[
    (r##"\bRuntime\s*\.\s*getRuntime|\bProcessBuilder\b|\bProcess\b\s+\w+\s*=|\bjava\.lang\.reflect\b|\bsun\.misc\b|\bjdk\.internal\b|\bClassLoader\b|\bSystem\s*\.\s*(load|loadLibrary|setSecurityManager|setProperty|setIn|setOut|setErr)\b"##, false, "啟動程式／反射／載入原生函式庫"),
    (r##"\bjava\.io\.(File|FileWriter|FileOutputStream|RandomAccessFile|PrintWriter)\b|\bFile(Writer|OutputStream)\b|\bRandomAccessFile\b|\bnew\s+File\s*\(|\bjava\.nio\.file\b|\bFiles\s*\.|\bPaths\s*\."##, false, "檔案操作"),
    (r##"\bjava\.net\b|\bjavax\.net\b|\bSocket\b|\bURL(Connection)?\b|\bHttpClient\b"##, false, "網路功能"),
    (r##"\bSystem\s*\.\s*exit\b\s*\(\s*-?\d{3,}"##, false, "異常的結束碼"),
];

pub const R_RUBY: &[Rule] = &[
    (r##"`[^`\n]+`|%x[\[{(]|\b(system|exec|spawn|fork|syscall|IO\.popen|Open3|Kernel\.(system|exec|spawn)|Process\.(spawn|kill|daemon))\b"##, false, "啟動其他程式（system／exec／反引號等）"),
    (r##"\b(File|FileUtils|Dir|IO)\s*\.\s*(open|write|delete|unlink|rm|rm_rf|rm_r|rmdir|mkdir|rename|chmod|chown|symlink|truncate|binwrite|new|popen|foreach|read|readlines)\b|\bFileUtils\b"##, false, "檔案操作"),
    (r##"\b(Socket|TCPSocket|TCPServer|UDPSocket|Net::HTTP|open-uri|URI\.open)\b|require\s*['"](socket|net\/|open-uri)"##, false, "網路功能"),
    (r##"\beval\b|\binstance_eval\b|\bclass_eval\b|\brequire\s*['"](?!set|json|date|time|prime|bigdecimal|securerandom|digest|stringio)"##, false, "eval／載入外部程式庫"),
];

pub const R_PHP: &[Rule] = &[
    (r##"\b(exec|shell_exec|system|passthru|popen|proc_open|pcntl_\w+|eval|assert|create_function|dl|putenv|ini_set|set_include_path|mail)\s*\(|`[^`\n]+`"##, false, "啟動程式／eval／修改設定"),
    (r##"\b(file_put_contents|fopen|fwrite|fputs|unlink|rmdir|mkdir|rename|copy|chmod|chown|touch|symlink|tempnam|tmpfile|file|readfile|include|include_once|require|require_once|move_uploaded_file)\b"##, false, "檔案操作／引入檔案"),
    (r##"\b(curl_\w+|fsockopen|stream_socket_\w+|socket_\w+|file_get_contents\s*\(\s*['"]https?)"##, false, "網路功能"),
];

pub const R_PERL: &[Rule] = &[
    (r##"\b(system|exec|fork|qx|syscall|kill|eval|open\s*\(?\s*[A-Za-z_$]+\s*,\s*['"]\s*\||open2|open3)\b|`[^`\n]+`"##, false, "啟動其他程式／eval"),
    (r##"\b(unlink|rmdir|mkdir|rename|chmod|chown|symlink|link|truncate|utime|opendir|File::(Copy|Path|Temp|Find))\b|\bopen\s*\(?[^;\n]*['"]\s*[>+]|\bopen\s*\(?[^;\n]*,\s*['"]?[>+]"##, false, "檔案寫入／刪除"),
    (r##"\b(IO::Socket|Socket|LWP|HTTP::|Net::|socket)\b"##, false, "網路功能"),
    (r##"\b(require|use)\s+(?!strict|warnings|utf8|feature|List::Util|Data::Dumper|POSIX|Time::|Math::|constant|integer|bigint|bignum|Scalar::Util)[\w:]+"##, false, "載入外部模組"),
];

pub const R_LUA: &[Rule] = &[
    (r##"\bos\s*\.\s*(execute|remove|rename|exit|tmpname|setlocale|getenv)\b|\bio\s*\.\s*(popen|open|output|input|lines|tmpfile)\b|\bio\.stdout:setvbuf"##, false, "啟動程式／檔案操作"),
    (r##"\b(require|dofile|loadfile|load|loadstring|package|debug|collectgarbage\s*\(\s*["']stop)\b"##, false, "載入外部程式／debug／package"),
];

pub fn lang_rules(id: &str) -> &'static [Rule] {
    match id {
        "c" => R_C,
        "cpp" => R_CPP,
        "rust" => R_RUST,
        "go" => R_GO,
        "java" => R_JAVA,
        "ruby" => R_RUBY,
        "php" => R_PHP,
        "perl" => R_PERL,
        "lua" => R_LUA,
        _ => &[],
    }
}
