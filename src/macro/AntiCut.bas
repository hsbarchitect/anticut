' ============================================================
' AntiCut.bas — CorelDRAW VBA Macro Bridge
' Compatible: CorelDRAW 2020, 2021, 2022, 2023, 2024, 2025
' Architecture: Exports shape data to AntiCut Engine,
'               receives nesting result and places shapes.
' ============================================================

Option Explicit

' ────────────────────────────────────────────────────────────
' CONSTANTS
' ────────────────────────────────────────────────────────────
Private Const APP_NAME     As String = "AntiCut"
Private Const APP_VERSION  As String = "1.0.0"
Private Const ENGINE_EXE   As String = "anticut-engine.exe"
Private Const TEMP_INPUT   As String = "anticut_input.json"
Private Const TEMP_OUTPUT  As String = "anticut_output.json"

' ────────────────────────────────────────────────────────────
' ENTRY POINTS (called from toolbar buttons)
' ────────────────────────────────────────────────────────────

' Main nesting entry point
Public Sub AntiCut_OpenNesting()
    If Not HasActiveDocument() Then Exit Sub
    Dim shapes As ShapeRange
    Set shapes = GetSelectedOrAll()
    If shapes.Count = 0 Then
        MsgBox "Lutfen yerlestirmek istediginiz sekilleri secin.", vbExclamation, APP_NAME
        Exit Sub
    End If
    ExportShapesAndLaunchUI shapes, "nesting"
End Sub

' Material & cost calculator
Public Sub AntiCut_OpenCalculator()
    If Not HasActiveDocument() Then Exit Sub
    ExportShapesAndLaunchUI GetSelectedOrAll(), "calculator"
End Sub

' Contour / Offset tool
Public Sub AntiCut_Offset()
    If Not HasActiveDocument() Then Exit Sub
    Dim sel As ShapeRange
    Set sel = ActiveSelectionRange
    If sel.Count = 0 Then
        MsgBox "Lutfen en az bir sekil secin.", vbExclamation, APP_NAME
        Exit Sub
    End If
    ExportShapesAndLaunchUI sel, "offset"
End Sub

' Import nesting result back into CorelDRAW
Public Sub AntiCut_ImportResult()
    Dim tempPath As String
    tempPath = GetTempPath() & TEMP_OUTPUT
    If Dir(tempPath) = "" Then
        MsgBox "Henuz bir nesting sonucu bulunamadi. Once AntiCut panelini calistirin.", vbExclamation, APP_NAME
        Exit Sub
    End If
    ImportNestingResult tempPath
End Sub

' Show about dialog
Public Sub AntiCut_About()
    MsgBox APP_NAME & " v" & APP_VERSION & Chr(13) & Chr(13) & _
           "CorelDRAW 2020-2025 Destekli" & Chr(13) & _
           "True Shape Nesting Engine" & Chr(13) & Chr(13) & _
           "Gelistirici: ANTI APP", _
           vbInformation, APP_NAME
End Sub

' ────────────────────────────────────────────────────────────
' CORE: SHAPE EXPORT
' ────────────────────────────────────────────────────────────

Private Sub ExportShapesAndLaunchUI(shapes As ShapeRange, mode As String)
    Dim json As String
    Dim tempPath As String
    tempPath = GetTempPath() & TEMP_INPUT

    json = BuildShapeJSON(shapes, mode)
    WriteTextFile tempPath, json

    LaunchAntiCutEngine tempPath, mode
End Sub

Private Function BuildShapeJSON(shapes As ShapeRange, mode As String) As String
    Dim sb As String
    Dim i As Integer
    Dim s As Shape

    sb = "{" & Chr(13)
    sb = sb & "  ""version"": """ & APP_VERSION & """," & Chr(13)
    sb = sb & "  ""mode"": """ & mode & """," & Chr(13)
    sb = sb & "  ""document_unit"": """ & GetUnitName() & """," & Chr(13)
    sb = sb & "  ""shapes"": [" & Chr(13)

    For i = 1 To shapes.Count
        Set s = shapes(i)
        sb = sb & "    {" & Chr(13)
        sb = sb & "      ""id"": " & s.StaticID & "," & Chr(13)
        sb = sb & "      ""name"": """ & EscapeJSON(s.Name) & """," & Chr(13)
        sb = sb & "      ""type"": """ & GetShapeTypeName(s.Type) & """," & Chr(13)
        sb = sb & "      ""x"": " & FmtDec(s.LeftX) & "," & Chr(13)
        sb = sb & "      ""y"": " & FmtDec(s.BottomY) & "," & Chr(13)
        sb = sb & "      ""width"": " & FmtDec(s.SizeWidth) & "," & Chr(13)
        sb = sb & "      ""height"": " & FmtDec(s.SizeHeight) & "," & Chr(13)
        sb = sb & "      ""path"": """ & GetShapePath(s) & """" & Chr(13)

        If i < shapes.Count Then
            sb = sb & "    }," & Chr(13)
        Else
            sb = sb & "    }" & Chr(13)
        End If
    Next i

    sb = sb & "  ]" & Chr(13)
    sb = sb & "}"
    BuildShapeJSON = sb
End Function

' Export shape outline as SVG path string
Private Function GetShapePath(s As Shape) As String
    Dim result As String
    result = ""

    On Error GoTo NoPath

    Dim curve As Curve
    Dim subPath As SubPath
    Dim seg As Segment

    ' Convert to curve if needed
    Dim tempShape As Shape
    Set tempShape = s.Duplicate
    tempShape.ConvertToCurves

    ' If it's a group (e.g. converted text or original group), combine it to a single curve
    If tempShape.Type = cdrGroupShape Then
        Dim sr As ShapeRange
        Set sr = tempShape.UngroupAllEx
        Set tempShape = sr.Combine
    End If

    Set curve = tempShape.Curve
    Dim sp As Integer
    For sp = 1 To curve.SubPaths.Count
        Set subPath = curve.SubPaths(sp)
        Dim nd As Integer
        For nd = 1 To subPath.Segments.Count
            Set seg = subPath.Segments(nd)
            result = result & FmtDec(seg.StartNode.PositionX, 2) & "," & _
                              FmtDec(seg.StartNode.PositionY, 2) & " "
        Next nd
    Next sp

    tempShape.Delete
    GetShapePath = Trim(result)
    Exit Function

NoPath:
    On Error Resume Next
    If Not tempShape Is Nothing Then tempShape.Delete
    GetShapePath = ""
End Function

' ────────────────────────────────────────────────────────────
' CORE: NESTING RESULT IMPORT
' ────────────────────────────────────────────────────────────

Private Sub ImportNestingResult(filePath As String)
    Dim json As String
    json = ReadTextFile(filePath)
    
    If InStr(json, """placements""") = 0 Then
        MsgBox "Gecersiz nesting sonucu veya bos yerlesim.", vbCritical, APP_NAME
        Exit Sub
    End If

    ' Active Document check
    Dim doc As Document
    Set doc = ActiveDocument
    If doc Is Nothing Then Exit Sub
    
    ' Optimize rendering speed during shape movements
    On Error GoTo CleanUp
    doc.BeginCommandGroup "AntiCut Nesting"
    
    ' In CorelDRAW VBA, we can turn off screen redraw to make shape duplication and movement extremely fast
    Application.Optimization = True

    ' We split by "}" to get each placement object
    Dim parts() As String
    parts = Split(json, "}")
    
    Dim i As Long
    Dim placedIDs As New Collection
    
    For i = 0 To UBound(parts)
        Dim part As String
        part = parts(i)
        
        If InStr(part, """original_id""") > 0 Then
            Dim origId As Long
            Dim x As Double, y As Double, rot As Double
            
            origId = Val(ExtractJSONValue(part, "original_id"))
            x = Val(ExtractJSONValue(part, "x"))
            y = Val(ExtractJSONValue(part, "y"))
            rot = Val(ExtractJSONValue(part, "rotation"))
            
            ' Find the shape by its StaticID
            Dim s As Shape
            Set s = FindShapeByStaticID(origId)
            
            If Not s Is Nothing Then
                Dim isFirst As Boolean
                isFirst = True
                On Error Resume Next
                placedIDs.Add origId, CStr(origId)
                If Err.Number <> 0 Then
                    isFirst = False
                    Err.Clear
                End If
                On Error GoTo CleanUp
                
                Dim targetShape As Shape
                If isFirst Then
                    Set targetShape = s
                Else
                    Set targetShape = s.Duplicate()
                End If
                
                ' Rotate first (since rotation center is shape center)
                If rot <> 0 Then
                    targetShape.Rotate rot
                End If
                
                ' Set the bottom-left corner of the shape's bounding box
                targetShape.LeftX = x
                targetShape.BottomY = y
            End If
        End If
    Next i

CleanUp:
    Application.Optimization = False
    doc.EndCommandGroup
    Application.Refresh
    
    If Err.Number <> 0 Then
        MsgBox "Nesting yerlestirilirken bir hata olustu: " & Err.Description, vbCritical, APP_NAME
    End If
End Sub

Private Function FindShapeByStaticID(id As Long) As Shape
    Dim s As Shape
    If ActiveDocument Is Nothing Then Exit Function
    
    If Not ActivePage Is Nothing Then
        Set s = ActivePage.FindShape(StaticID:=id)
    End If
    
    If s Is Nothing Then
        ' Search entire document
        Dim pg As Page
        For Each pg In ActiveDocument.Pages
            Set s = pg.FindShape(StaticID:=id)
            If Not s Is Nothing Then Exit For
        Next pg
    End If
    Set FindShapeByStaticID = s
End Function

Private Function ExtractJSONValue(json As String, key As String) As String
    Dim pos As Long
    pos = InStr(json, """" & key & """")
    If pos = 0 Then
        ExtractJSONValue = ""
        Exit Function
    End If
    
    ' Move past key and find colon
    pos = InStr(pos + Len(key) + 2, json, ":")
    If pos = 0 Then
        ExtractJSONValue = ""
        Exit Function
    End If
    
    pos = pos + 1
    
    Dim char As String
    Dim value As String
    value = ""
    
    ' Skip spaces, tabs, newlines, quotes before value
    Do While pos <= Len(json)
        char = Mid(json, pos, 1)
        If char <> " " And char <> vbTab And char <> Chr(13) And char <> Chr(10) And char <> """" Then
            Exit Do
        End If
        pos = pos + 1
    Loop
    
    ' Read until comma, closing brace, or end of line/string
    Do While pos <= Len(json)
        char = Mid(json, pos, 1)
        If char = "," Or char = "}" Or char = """" Or char = Chr(13) Or char = Chr(10) Then
            Exit Do
        End If
        value = value & char
        pos = pos + 1
    Loop
    
    ExtractJSONValue = Trim(value)
End Function

' ────────────────────────────────────────────────────────────
' ENGINE LAUNCHER
' ────────────────────────────────────────────────────────────

Private Sub LaunchAntiCutEngine(inputFile As String, mode As String)
    Dim installPath As String
    installPath = GetAntiCutInstallPath()
    
    Dim enginePath As String
    enginePath = installPath & ENGINE_EXE

    If Dir(enginePath) = "" Then
        ' Try fallback: look in Temp folder
        enginePath = GetTempPath() & ENGINE_EXE
    End If

    Dim cmd As String
    If Dir(enginePath) <> "" Then
        ' Launch compiled EXE (Production Mode)
        cmd = """" & enginePath & """ --input """ & inputFile & """ --mode " & mode
        Shell cmd, vbNormalFocus
    Else
        ' Fallback: Check if we are in development environment (source folders exist)
        Dim devUIPath As String
        devUIPath = installPath & "src\ui\"
        If Dir(devUIPath & "package.json") <> "" Then
            ' Launch via Electron dev mode (npm start)
            cmd = "cmd.exe /c cd /d """ & devUIPath & """ && npm start"
            Shell cmd, vbNormalFocus
        Else
            ' Neither EXE nor source code found
            MsgBox "AntiCut Engine veya kaynak kodlari bulunamadi!" & Chr(13) & _
                   "Beklenen konum (EXE): " & enginePath & Chr(13) & _
                   "Beklenen konum (Dev): " & devUIPath & "package.json", vbCritical, APP_NAME
        End If
    End If
End Sub

' ────────────────────────────────────────────────────────────
' HELPERS
' ────────────────────────────────────────────────────────────

Private Function HasActiveDocument() As Boolean
    HasActiveDocument = (ActiveDocument Is Nothing) = False
    If Not HasActiveDocument Then
        MsgBox "Lutfen once bir CorelDRAW belgesi acin.", vbExclamation, APP_NAME
    End If
End Function

Private Function GetSelectedOrAll() As ShapeRange
    Dim sr As ShapeRange
    On Error Resume Next
    Set sr = ActiveSelectionRange
    If sr Is Nothing Or sr.Count = 0 Then
        If Not ActiveDocument Is Nothing Then
            Set sr = ActivePage.FindShapes()
        End If
    End If
    Set GetSelectedOrAll = sr
End Function

Private Function GetUnitName() As String
    If ActiveDocument Is Nothing Then
        GetUnitName = "mm"
        Exit Function
    End If
    Select Case ActiveDocument.Unit
        Case cdrCentimeter: GetUnitName = "cm"
        Case cdrMillimeter: GetUnitName = "mm"
        Case cdrInch:       GetUnitName = "in"
        Case cdrPixel:      GetUnitName = "px"
        Case Else:          GetUnitName = "mm"
    End Select
End Function

Private Function GetShapeTypeName(shapeType As cdrShapeType) As String
    Select Case shapeType
        Case cdrRectangleShape:  GetShapeTypeName = "rectangle"
        Case cdrEllipseShape:    GetShapeTypeName = "ellipse"
        Case cdrCurveShape:      GetShapeTypeName = "curve"
        Case cdrTextShape:       GetShapeTypeName = "text"
        Case cdrGroupShape:      GetShapeTypeName = "group"
        Case Else:               GetShapeTypeName = "other"
    End Select
End Function

Private Function GetTempPath() As String
    GetTempPath = Environ("TEMP") & "\"
End Function

Private Function FmtDec(val As Double, Optional decimals As Integer = 4) As String
    Dim fmtStr As String
    fmtStr = "0." & String(decimals, "0")
    FmtDec = Replace(Format(val, fmtStr), ",", ".")
End Function

Private Function GetAntiCutInstallPath() As String
    Dim regPath As String
    regPath = ""
    On Error Resume Next
    Dim wsh As Object
    Set wsh = CreateObject("WScript.Shell")
    ' Try HKCU first (user-level installation, no admin needed)
    regPath = wsh.RegRead("HKCU\SOFTWARE\AntiCut\InstallPath")
    If regPath = "" Then
        ' Try HKLM next (system-wide installation)
        regPath = wsh.RegRead("HKLM\SOFTWARE\AntiCut\InstallPath")
    End If
    On Error GoTo DefaultPath
    If regPath <> "" Then
        GetAntiCutInstallPath = regPath & "\"
        Exit Function
    End If
DefaultPath:
    GetAntiCutInstallPath = "C:\Program Files\AntiCut\"
End Function

Private Sub WriteTextFile(filePath As String, content As String)
    Dim fNum As Integer
    fNum = FreeFile
    Open filePath For Output As #fNum
    Print #fNum, content
    Close #fNum
End Sub

Private Function ReadTextFile(filePath As String) As String
    Dim fNum As Integer
    Dim line As String
    Dim result As String
    fNum = FreeFile
    Open filePath For Input As #fNum
    Do While Not EOF(fNum)
        Line Input #fNum, line
        result = result & line & Chr(13)
    Loop
    Close #fNum
    ReadTextFile = result
End Function

Private Function EscapeJSON(s As String) As String
    s = Replace(s, "\", "\\")
    s = Replace(s, """", "\""")
    s = Replace(s, Chr(13), "\n")
    s = Replace(s, Chr(10), "\n")
    EscapeJSON = s
End Function
