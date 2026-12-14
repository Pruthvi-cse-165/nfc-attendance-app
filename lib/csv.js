/**
 * Escape a single CSV cell per RFC-4180, neutralizing leading spreadsheet formula triggers.
 */
function escapeCsvCell(value) {
  if (value === null || value === undefined) return '';
  let str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Convert attendance logs into an RFC-4180 CSV string.
 */
function logsToCsv(logs) {
  const headers = [
    'Log ID',
    'Date',
    'Time',
    'ISO Timestamp',
    'Student ID / Roll No',
    'Student Name',
    'Class / Section',
    'Subject / Session',
    'NFC Card ID',
    'Action',
    'Method',
    'Duration (min)'
  ];

  const rows = logs.map((log) => {
    const dt = new Date(log.timestamp);
    const localTime = Number.isNaN(dt.getTime())
      ? ''
      : dt.toLocaleTimeString('en-US', { hour12: false });

    return [
      log.id,
      log.date,
      localTime,
      log.timestamp,
      log.employeeId,
      log.userName,
      log.userRole || '',
      log.session || '',
      log.cardId || '',
      log.action,
      log.method || 'nfc',
      log.durationMinutes !== null && log.durationMinutes !== undefined ? log.durationMinutes : ''
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  return [headers.join(','), ...rows].join('\r\n');
}

module.exports = {
  escapeCsvCell,
  logsToCsv
};
