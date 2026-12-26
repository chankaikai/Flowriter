; 安裝／更新完成後通知 Windows 圖示已變更，桌面與開始功能表捷徑就會換成新圖示（否則會一直顯示快取的舊圖示）
!macro NSIS_HOOK_POSTINSTALL
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
