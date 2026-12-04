; Registro de ValleRead en Windows (solo para el usuario actual).
;
; electron-builder, con "fileAssociations", solo pone un ProgId genérico («Markdown», «Texto») como valor por
; defecto de la extensión: ValleRead no salía en Configuración › Aplicaciones predeterminadas ni en la lista
; de «Abrir con». Aquí se registra como aplicación (Capabilities + RegisteredApplications), con ProgIds
; propios en OpenWithProgids y la entrada Applications\ValleRead.exe. Windows no deja que un programa se
; ponga como predeterminado por su cuenta (UserChoice va firmado): eso lo elige el usuario.

!include LogicLib.nsh

!define VR_CAPS "Software\ValleRead\Capabilities"
!define VR_APP "Software\Classes\Applications\ValleRead.exe"
!define VR_MUI "Software\Classes\Local Settings\Software\Microsoft\Windows\Shell\MuiCache"

!macro VrProgId PROGID DESC
  WriteRegStr HKCU "Software\Classes\${PROGID}" "" "${DESC}"
  WriteRegStr HKCU "Software\Classes\${PROGID}" "FriendlyTypeName" "${DESC}"
  WriteRegStr HKCU "Software\Classes\${PROGID}\DefaultIcon" "" "$INSTDIR\ValleRead.exe,0"
  WriteRegStr HKCU "Software\Classes\${PROGID}\shell\open" "FriendlyAppName" "ValleRead"
  WriteRegStr HKCU "Software\Classes\${PROGID}\shell\open\command" "" '"$INSTDIR\ValleRead.exe" "%1"'
!macroend

; SETDEFAULT: 1 = si la extensión no tiene programa (o tenía el ProgId viejo de ValleRead), pasa a ser ValleRead
!macro VrExt EXT PROGID SETDEFAULT
  WriteRegStr HKCU "Software\Classes\${EXT}\OpenWithProgids" "${PROGID}" ""
  WriteRegStr HKCU "${VR_CAPS}\FileAssociations" "${EXT}" "${PROGID}"
  WriteRegStr HKCU "${VR_APP}\SupportedTypes" "${EXT}" ""
  ReadRegStr $0 HKCU "Software\Classes\${EXT}" ""
  ${If} ${SETDEFAULT} == 1
    ${If} $0 == ""
    ${OrIf} $0 == "Markdown"
      WriteRegStr HKCU "Software\Classes\${EXT}" "" "${PROGID}"
    ${EndIf}
  ${Else}
    ; la 1.1.0 ponía «Texto» como programa de los .txt por encima del Bloc de notas, y su desinstalador
    ; (que se ejecuta al actualizar) lo deja vacío, que también tapa el de Windows: se quita en los dos casos
    ${If} $0 == ""
    ${OrIf} $0 == "Texto"
      DeleteRegValue HKCU "Software\Classes\${EXT}" ""
    ${EndIf}
  ${EndIf}
  ; copias que dejaba electron-builder con "fileAssociations"
  DeleteRegValue HKCU "Software\Classes\${EXT}" "Markdown_backup"
  DeleteRegValue HKCU "Software\Classes\${EXT}" "Texto_backup"
!macroend

!macro VrUnExt EXT PROGID
  DeleteRegValue HKCU "Software\Classes\${EXT}\OpenWithProgids" "${PROGID}"
  ReadRegStr $0 HKCU "Software\Classes\${EXT}" ""
  ${If} $0 == "${PROGID}"
    DeleteRegValue HKCU "Software\Classes\${EXT}" ""
  ${EndIf}
!macroend

; quita los ProgIds genéricos de la 1.1.0 si eran de ValleRead
!macro VrOldProgId PROGID
  ReadRegStr $0 HKCU "Software\Classes\${PROGID}\shell\open\command" ""
  ${If} $0 == '$INSTDIR\ValleRead.exe "%1"'
  ${OrIf} $0 == '"$INSTDIR\ValleRead.exe" "%1"'
    DeleteRegKey HKCU "Software\Classes\${PROGID}"
  ${EndIf}
!macroend

!macro customInstall
  !insertmacro VrOldProgId "Markdown"
  !insertmacro VrOldProgId "Texto"

  !insertmacro VrProgId "ValleRead.Markdown" "Documento Markdown"
  !insertmacro VrProgId "ValleRead.Texto" "Documento de texto"

  WriteRegStr HKCU "${VR_APP}" "FriendlyAppName" "ValleRead"
  WriteRegStr HKCU "${VR_APP}\DefaultIcon" "" "$INSTDIR\ValleRead.exe,0"
  WriteRegStr HKCU "${VR_APP}\shell\open\command" "" '"$INSTDIR\ValleRead.exe" "%1"'

  WriteRegStr HKCU "${VR_CAPS}" "ApplicationName" "ValleRead"
  WriteRegStr HKCU "${VR_CAPS}" "ApplicationDescription" "Leer, escribir y organizar documentos Markdown y de texto"
  WriteRegStr HKCU "${VR_CAPS}" "ApplicationIcon" "$INSTDIR\ValleRead.exe,0"
  WriteRegStr HKCU "Software\RegisteredApplications" "ValleRead" "${VR_CAPS}"

  !insertmacro VrExt ".md" "ValleRead.Markdown" 1
  !insertmacro VrExt ".markdown" "ValleRead.Markdown" 1
  !insertmacro VrExt ".mdown" "ValleRead.Markdown" 1
  !insertmacro VrExt ".mkd" "ValleRead.Markdown" 1
  !insertmacro VrExt ".txt" "ValleRead.Texto" 0

  ; Windows guarda el nombre y el fabricante del exe la primera vez que lo ve; hasta la 1.1.1 eran la
  ; descripción larga y «GitHub, Inc.» (de Electron). Se borran para que los vuelva a leer del exe.
  DeleteRegValue HKCU "${VR_MUI}" "$INSTDIR\ValleRead.exe.FriendlyAppName"
  DeleteRegValue HKCU "${VR_MUI}" "$INSTDIR\ValleRead.exe.ApplicationCompany"

  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro customUnInstall
  !insertmacro VrUnExt ".md" "ValleRead.Markdown"
  !insertmacro VrUnExt ".markdown" "ValleRead.Markdown"
  !insertmacro VrUnExt ".mdown" "ValleRead.Markdown"
  !insertmacro VrUnExt ".mkd" "ValleRead.Markdown"
  !insertmacro VrUnExt ".txt" "ValleRead.Texto"
  DeleteRegKey HKCU "Software\Classes\ValleRead.Markdown"
  DeleteRegKey HKCU "Software\Classes\ValleRead.Texto"
  DeleteRegKey HKCU "${VR_APP}"
  DeleteRegValue HKCU "Software\RegisteredApplications" "ValleRead"
  DeleteRegKey HKCU "Software\ValleRead"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
