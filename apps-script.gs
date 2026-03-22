// ============================================================
//  TASKFLOW FOCUS — Google Apps Script  v2.0
//
//  CÓMO DESPLEGAR:
//  1. Ve a script.google.com → Nuevo proyecto
//  2. Borra el código existente y pega todo esto
//  3. Menú: Implementar → Nueva implementación
//  4. Tipo: Aplicación web
//  5. Ejecutar como: Yo (tu@gmail.com)
//  6. Quién tiene acceso: Cualquier usuario
//  7. Clic en Implementar → Autoriza los permisos
//  8. Copia la URL que termina en /exec
//  9. Pégala en TaskFlow Focus → ⛁ Sheets
// ============================================================

// Nombre de la hoja donde se guardan los registros
var SHEET_NAME = 'Log';

// ============================================================
//  doPost — Recibe una nueva sesión desde TaskFlow
// ============================================================
function doPost(e) {
  var ss    = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = getOrCreateSheet(ss);

  var data;
  try {
    data = JSON.parse(e.postData.contents);
  } catch (err) {
    return jsonResponse({ status: 'error', message: 'JSON inválido' });
  }

  var fecha   = new Date();
  var tarea   = data.tarea   || 'Sin Tarea';
  var minutos = Number(data.minutos) || 0;
  var nota    = data.nota    || '';

  // Guardar fila
  sheet.appendRow([fecha, tarea, minutos, nota]);

  // Formatear columna de fecha
  var lastRow = sheet.getLastRow();
  sheet.getRange(lastRow, 1).setNumberFormat('dd/mm/yyyy hh:mm');

  // Auto-ajustar columnas
  sheet.autoResizeColumns(1, 4);

  return jsonResponse({ status: 'ok', message: 'Guardado correctamente' });
}

// ============================================================
//  doGet — Devuelve todos los registros como JSON
//          para que TaskFlow sincronice el historial
// ============================================================
function doGet(e) {
  var params = e ? e.parameter : {};
  var action = params.action || 'getAll';

  if (action === 'getAll') {
    return getAllSessions();
  }

  return jsonResponse({ status: 'error', message: 'Acción desconocida: ' + action });
}

function getAllSessions() {
  var ss    = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(SHEET_NAME);

  if (!sheet || sheet.getLastRow() <= 1) {
    return jsonResponse({ status: 'ok', data: [] });
  }

  // Leer todas las filas (saltando la cabecera)
  var range  = sheet.getRange(2, 1, sheet.getLastRow() - 1, 4);
  var values = range.getValues();
  var tz     = Session.getScriptTimeZone();

  var rows = values
    .filter(function(row) { return row[0] !== ''; }) // ignorar filas vacías
    .map(function(row) {
      var fecha = row[0];
      var dateStr = '';
      try {
        dateStr = Utilities.formatDate(new Date(fecha), tz, 'yyyy-MM-dd');
      } catch(_) {
        dateStr = String(fecha).slice(0, 10);
      }
      return {
        date:    dateStr,
        task:    String(row[1] || ''),
        minutes: Number(row[2]) || 0,
        notes:   String(row[3] || ''),
      };
    });

  return jsonResponse({ status: 'ok', data: rows });
}

// ============================================================
//  HELPERS
// ============================================================

/**
 * Obtiene la hoja "Log" o la crea con cabecera si no existe.
 */
function getOrCreateSheet(ss) {
  var sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAME);
    // Cabecera
    var header = sheet.getRange(1, 1, 1, 4);
    header.setValues([['Fecha', 'Actividad', 'Minutos', 'Notas']]);
    header.setFontWeight('bold');
    header.setBackground('#1a73e8');
    header.setFontColor('#ffffff');
    sheet.setFrozenRows(1);
    sheet.setColumnWidth(1, 160);
    sheet.setColumnWidth(2, 160);
    sheet.setColumnWidth(3, 80);
    sheet.setColumnWidth(4, 300);
  }
  return sheet;
}

/**
 * Devuelve una respuesta JSON con headers CORS.
 */
function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
