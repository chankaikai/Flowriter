// 由 /tmp/gen/i.py 產生：原生對話框與視窗標題的多語言表（鍵是繁體中文原文）。
use std::sync::RwLock;

static LANG: RwLock<String> = RwLock::new(String::new());

pub fn set_lang(l: &str) {
    if let Ok(mut g) = LANG.write() {
        *g = l.to_string();
    }
}

/// 取得目前語言的文字；繁體中文與找不到時回傳原文。
pub fn t(zh: &str) -> String {
    let lang = LANG.read().map(|g| g.clone()).unwrap_or_default();
    let idx = match lang.as_str() {
        "zh-CN" => 0,
        "en" => 1,
        "ja" => 2,
        "ko" => 3,
        "es" => 4,
        "fr" => 5,
        "de" => 6,
        "it" => 7,
        "ru" => 8,
        "ar" => 9,
        "hi" => 10,
        "pt" => 11,
        _ => return zh.to_string(),
    };
    match zh {
        "要退出 Flowriter 嗎？" => ["要退出 Flowriter 吗？", "Quit Flowriter?", "Flowriter を終了しますか？", "Flowriter를 종료할까요?", "¿Salir de Flowriter?", "Quitter Flowriter ?", "Flowriter beenden?", "Uscire da Flowriter?", "Выйти из Flowriter?", "هل تريد الخروج من Flowriter؟", "क्या Flowriter से बाहर निकलें?", "Sair do Flowriter?"][idx].to_string(),
        "退出" => ["退出", "Quit", "終了", "종료", "Salir", "Quitter", "Beenden", "Esci", "Выйти", "خروج", "बाहर निकलें", "Sair"][idx].to_string(),
        "取消" => ["取消", "Cancel", "キャンセル", "취소", "Cancelar", "Annuler", "Abbrechen", "Annulla", "Отмена", "إلغاء", "रद्द करें", "Cancelar"][idx].to_string(),
        "有尚未儲存的更改，要儲存嗎？" => ["有尚未保存的更改，要保存吗？", "You have unsaved changes. Save them?", "未保存の変更があります。保存しますか？", "저장하지 않은 변경 사항이 있습니다. 저장할까요?", "Hay cambios sin guardar. ¿Quieres guardarlos?", "Des modifications ne sont pas enregistrées. Les enregistrer ?", "Es gibt ungespeicherte Änderungen. Speichern?", "Ci sono modifiche non salvate. Salvarle?", "Есть несохранённые изменения. Сохранить?", "توجد تغييرات غير محفوظة. هل تريد حفظها؟", "बिना सहेजे बदलाव हैं। क्या उन्हें सहेजें?", "Há alterações não salvas. Deseja salvá-las?"][idx].to_string(),
        "是" => ["是", "Yes", "はい", "예", "Sí", "Oui", "Ja", "Sì", "Да", "نعم", "हाँ", "Sim"][idx].to_string(),
        "否" => ["否", "No", "いいえ", "아니요", "No", "Non", "Nein", "No", "Нет", "لا", "नहीं", "Não"][idx].to_string(),
        "有尚未儲存的更改，要先儲存嗎？\n選「不儲存」會捨棄這些更改。" => ["有尚未保存的更改，要先保存吗？\n选“不保存”会丢弃这些更改。", "You have unsaved changes. Save them first?\nChoosing \"Don't Save\" discards them.", "未保存の変更があります。先に保存しますか？\n「保存しない」を選ぶと変更は破棄されます。", "저장하지 않은 변경 사항이 있습니다. 먼저 저장할까요?\n\"저장 안 함\"을 선택하면 변경 사항이 사라집니다.", "Hay cambios sin guardar. ¿Guardarlos primero?\nSi eliges «No guardar», se descartarán.", "Des modifications ne sont pas enregistrées. Les enregistrer d'abord ?\nChoisir « Ne pas enregistrer » les abandonne.", "Es gibt ungespeicherte Änderungen. Zuerst speichern?\nMit „Nicht speichern“ werden sie verworfen.", "Ci sono modifiche non salvate. Salvarle prima?\nScegliendo «Non salvare» verranno scartate.", "Есть несохранённые изменения. Сохранить их?\nПри выборе «Не сохранять» они будут потеряны.", "لديك تغييرات غير محفوظة. هل تريد حفظها أولاً؟\nاختيار «عدم الحفظ» يتجاهلها.", "आपके बदलाव सहेजे नहीं गए हैं। पहले सहेजें?\n\"न सहेजें\" चुनने पर वे हट जाएंगे।", "Há alterações não salvas. Salvar primeiro?\nEscolher \"Não salvar\" descarta as alterações."][idx].to_string(),
        "儲存" => ["保存", "Save", "保存", "저장", "Guardar", "Enregistrer", "Speichern", "Salva", "Сохранить", "حفظ", "सहेजें", "Salvar"][idx].to_string(),
        "其他選項…" => ["其他选项…", "More Options…", "その他…", "다른 옵션…", "Más opciones…", "Autres options…", "Weitere Optionen…", "Altre opzioni…", "Другие варианты…", "خيارات أخرى…", "अन्य विकल्प…", "Mais opções…"][idx].to_string(),
        "要捨棄未儲存的更改嗎？" => ["要丢弃未保存的更改吗？", "Discard unsaved changes?", "未保存の変更を破棄しますか？", "저장하지 않은 변경 사항을 버릴까요?", "¿Descartar los cambios sin guardar?", "Abandonner les modifications non enregistrées ?", "Ungespeicherte Änderungen verwerfen?", "Scartare le modifiche non salvate?", "Отменить несохранённые изменения?", "هل تريد تجاهل التغييرات غير المحفوظة؟", "बिना सहेजे बदलाव छोड़ दें?", "Descartar as alterações não salvas?"][idx].to_string(),
        "不儲存" => ["不保存", "Don't Save", "保存しない", "저장 안 함", "No guardar", "Ne pas enregistrer", "Nicht speichern", "Non salvare", "Не сохранять", "عدم الحفظ", "न सहेजें", "Não salvar"][idx].to_string(),
        "有尚未儲存的更改\n重啟更新會捨棄這些更改。" => ["有尚未保存的更改\n重启更新会丢弃这些更改。", "You have unsaved changes.\nRestarting to update will discard them.", "未保存の変更があります。\n再起動して更新すると破棄されます。", "저장하지 않은 변경 사항이 있습니다.\n재시작하여 업데이트하면 사라집니다.", "Hay cambios sin guardar.\nAl reiniciar para actualizar se descartarán.", "Des modifications ne sont pas enregistrées.\nRedémarrer pour mettre à jour les abandonnera.", "Es gibt ungespeicherte Änderungen.\nBeim Neustart zum Aktualisieren werden sie verworfen.", "Ci sono modifiche non salvate.\nRiavviando per aggiornare verranno scartate.", "Есть несохранённые изменения.\nПерезапуск для обновления их отменит.", "لديك تغييرات غير محفوظة.\nإعادة التشغيل للتحديث ستتجاهلها.", "आपके बदलाव सहेजे नहीं गए हैं।\nअपडेट के लिए पुनः आरंभ करने पर वे हट जाएंगे।", "Há alterações não salvas.\nReiniciar para atualizar irá descartá-las."][idx].to_string(),
        "不儲存並更新" => ["不保存并更新", "Update Without Saving", "保存せずに更新", "저장하지 않고 업데이트", "Actualizar sin guardar", "Mettre à jour sans enregistrer", "Ohne Speichern aktualisieren", "Aggiorna senza salvare", "Обновить без сохранения", "التحديث دون حفظ", "बिना सहेजे अपडेट करें", "Atualizar sem salvar"][idx].to_string(),
        "取消（我先儲存）" => ["取消（我先保存）", "Cancel (I'll save first)", "キャンセル（先に保存する）", "취소(먼저 저장)", "Cancelar (guardaré antes)", "Annuler (j'enregistre d'abord)", "Abbrechen (ich speichere zuerst)", "Annulla (salvo prima)", "Отмена (сначала сохраню)", "إلغاء (سأحفظ أولاً)", "रद्द करें (पहले सहेजूँगा)", "Cancelar (vou salvar antes)"][idx].to_string(),
        "備份使用者資料" => ["备份用户数据", "Back Up User Data", "ユーザーデータをバックアップ", "사용자 데이터 백업", "Copia de seguridad de datos", "Sauvegarder les données", "Benutzerdaten sichern", "Backup dei dati utente", "Резервная копия данных", "نسخ احتياطي لبيانات المستخدم", "उपयोगकर्ता डेटा बैकअप", "Backup dos dados do usuário"][idx].to_string(),
        "匯入備份" => ["导入备份", "Import Backup", "バックアップを読み込む", "백업 가져오기", "Importar copia de seguridad", "Importer une sauvegarde", "Sicherung importieren", "Importa backup", "Импорт резервной копии", "استيراد نسخة احتياطية", "बैकअप आयात करें", "Importar backup"][idx].to_string(),
        "Flowriter 備份" => ["Flowriter 备份", "Flowriter Backup", "Flowriter バックアップ", "Flowriter 백업", "Copia de Flowriter", "Sauvegarde Flowriter", "Flowriter-Sicherung", "Backup di Flowriter", "Резервная копия Flowriter", "نسخة Flowriter الاحتياطية", "Flowriter बैकअप", "Backup do Flowriter"][idx].to_string(),
        "選擇新的資料資料夾" => ["选择新的数据文件夹", "Choose a New Data Folder", "新しいデータフォルダーを選択", "새 데이터 폴더 선택", "Elegir nueva carpeta de datos", "Choisir un nouveau dossier de données", "Neuen Datenordner wählen", "Scegli la nuova cartella dati", "Выберите новую папку данных", "اختر مجلد بيانات جديداً", "नया डेटा फ़ोल्डर चुनें", "Escolher nova pasta de dados"][idx].to_string(),
        "選擇音樂庫資料夾" => ["选择音乐库文件夹", "Choose Music Library Folder", "ミュージックライブラリのフォルダーを選択", "음악 라이브러리 폴더 선택", "Elegir carpeta de la biblioteca musical", "Choisir le dossier de la bibliothèque musicale", "Musikbibliotheksordner wählen", "Scegli la cartella della libreria musicale", "Выберите папку музыкальной библиотеки", "اختر مجلد مكتبة الموسيقى", "संगीत लाइब्रेरी फ़ोल्डर चुनें", "Escolher pasta da biblioteca de música"][idx].to_string(),
        "匯入音樂" => ["导入音乐", "Import Music", "音楽を読み込む", "음악 가져오기", "Importar música", "Importer de la musique", "Musik importieren", "Importa musica", "Импорт музыки", "استيراد الموسيقى", "संगीत आयात करें", "Importar música"][idx].to_string(),
        "音訊" => ["音频", "Audio", "オーディオ", "오디오", "Audio", "Audio", "Audio", "Audio", "Аудио", "صوت", "ऑडियो", "Áudio"][idx].to_string(),
        "選擇封面圖片" => ["选择封面图片", "Choose Cover Image", "カバー画像を選択", "표지 이미지 선택", "Elegir imagen de portada", "Choisir une image de couverture", "Titelbild wählen", "Scegli l'immagine di copertina", "Выберите обложку", "اختر صورة الغلاف", "कवर छवि चुनें", "Escolher imagem de capa"][idx].to_string(),
        "圖片" => ["图片", "Images", "画像", "이미지", "Imágenes", "Images", "Bilder", "Immagini", "Изображения", "صور", "चित्र", "Imagens"][idx].to_string(),
        "選擇錄音檔（建議可無縫循環的 ogg / mp3 / wav）" => ["选择录音文件（建议可无缝循环的 ogg / mp3 / wav）", "Choose a recording (a seamlessly loopable ogg / mp3 / wav is best)", "録音ファイルを選択（シームレスにループできる ogg / mp3 / wav を推奨）", "녹음 파일 선택(끊김 없이 반복되는 ogg / mp3 / wav 권장)", "Elige una grabación (ideal: ogg / mp3 / wav que se repita sin cortes)", "Choisir un enregistrement (de préférence ogg / mp3 / wav bouclable)", "Aufnahme wählen (am besten nahtlos loopbares ogg / mp3 / wav)", "Scegli una registrazione (meglio ogg / mp3 / wav in loop continuo)", "Выберите запись (лучше ogg / mp3 / wav без швов для зацикливания)", "اختر تسجيلاً (يُفضّل ogg / mp3 / wav قابل للتكرار بسلاسة)", "रिकॉर्डिंग चुनें (बिना रुकावट लूप होने वाली ogg / mp3 / wav बेहतर)", "Escolha uma gravação (de preferência ogg / mp3 / wav em loop contínuo)"][idx].to_string(),
        "選擇要放輪播圖 PNG 的資料夾" => ["选择存放轮播图 PNG 的文件夹", "Choose a folder for the carousel PNGs", "カルーセル PNG の保存先フォルダーを選択", "캐러셀 PNG를 저장할 폴더 선택", "Elige la carpeta para los PNG del carrusel", "Choisir le dossier des PNG du carrousel", "Ordner für die Karussell-PNGs wählen", "Scegli la cartella per i PNG del carosello", "Выберите папку для PNG карусели", "اختر مجلداً لصور PNG الخاصة بالعرض الدوار", "कैरोसेल PNG के लिए फ़ोल्डर चुनें", "Escolha a pasta para os PNGs do carrossel"][idx].to_string(),
        "Flowriter 連結關係圖" => ["Flowriter 链接关系图", "Flowriter Link Graph", "Flowriter リンクグラフ", "Flowriter 링크 그래프", "Gráfico de enlaces de Flowriter", "Graphe des liens Flowriter", "Flowriter-Linkgraph", "Grafo dei link di Flowriter", "Граф связей Flowriter", "مخطط روابط Flowriter", "Flowriter लिंक ग्राफ़", "Grafo de links do Flowriter"][idx].to_string(),
        "Flowriter 收件匣" => ["Flowriter 收件箱", "Flowriter Inbox", "Flowriter 受信トレイ", "Flowriter 받은편지함", "Bandeja de Flowriter", "Boîte de réception Flowriter", "Flowriter-Posteingang", "Posta in arrivo di Flowriter", "Входящие Flowriter", "صندوق وارد Flowriter", "Flowriter इनबॉक्स", "Caixa de entrada do Flowriter"][idx].to_string(),
        "列印" => ["打印", "Print", "印刷", "인쇄", "Imprimir", "Imprimer", "Drucken", "Stampa", "Печать", "طباعة", "प्रिंट", "Imprimir"][idx].to_string(),
        _ => zh.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn translates_and_falls_back() {
        set_lang("en");
        assert_eq!(t("取消"), "Cancel");
        assert_eq!(t("沒有這個鍵"), "沒有這個鍵");
        set_lang("zh-TW");
        assert_eq!(t("取消"), "取消");
    }
}
