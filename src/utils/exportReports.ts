import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { BedRecord, PatientMovementEntry, ShiftSession } from '../types/handover';
import {
  calculateEwsScore,
  calculateHospitalDays,
  computeDailyCensus,
  DoctorSheetGroup,
  formatDateId,
  formatHospitalDays,
  getNextShiftLabel,
} from './ews';

function buildHandoverExcelWorkbook(
  beds: BedRecord[],
  session: ShiftSession,
  movements: PatientMovementEntry[]
): { wb: XLSX.WorkBook; filename: string } {
  const wb = XLSX.utils.book_new();
  const occupied = beds.filter((b) => b.occupied && b.patient);
  const census = computeDailyCensus(beds, movements, session.date);

  const nextShift = getNextShiftLabel(session.shift);

  // Sheet 1: Info Sif & Ringkasan Sensus
  const infoRows = [
    ['LAPORAN SERAH TERIMA KEPERAWATAN — RUANGAN SAKURA'],
    [],
    ['Tanggal Sif', session.date],
    ['Sif Berjalan', session.shift],
    ['Kashift Sif Berjalan', session.kashift || '-'],
    ['Perawat Pelaksana 1 (Berjalan)', session.perawatPelaksana1 || '-'],
    ['Perawat Pelaksana 2 (Berjalan)', session.perawatPelaksana2 || '-'],
    ['Sif Berikutnya', nextShift],
    ['Kashift Sif Berikutnya', session.nextKashift || '-'],
    ['Perawat Pelaksana 1 (Sif Berikutnya)', session.nextPerawatPelaksana1 || '-'],
    ['Perawat Pelaksana 2 (Sif Berikutnya)', session.nextPerawatPelaksana2 || '-'],
    ['Okupansi Bed', `${occupied.length} / 33 Bed`],
    ['Pasien Masuk (MRS) Hari Ini', census.mrsCount],
    ['Pasien Keluar (KRS) Hari Ini', census.krsCount],
    ['Selisih Bersih (MRS - KRS)', census.netChange],
    ['Terverifikasi Operan', `${occupied.filter((b) => b.handover.verified).length} / ${occupied.length}`],
    ['Catatan Umum Ruangan', session.generalWardNote || '-'],
  ];
  const wsInfo = XLSX.utils.aoa_to_sheet(infoRows);
  wsInfo['!cols'] = [{ wch: 36 }, { wch: 65 }];
  XLSX.utils.book_append_sheet(wb, wsInfo, 'Info Sif');

  // Sheet 2: Handover 33 Bed
  const bedHeaders = [
    'Ruang',
    'Bed',
    'Tim',
    'Status Bed',
    'Nama Pasien',
    'No. RM',
    'Umur / JK',
    'Tanggal Masuk',
    'Hari Rawat',
    'Diagnosa Medis',
    'Dokter DPJP',
    'Visite DPJP',
    'Konsulan / Rawat Bersama',
    'Kegawatan',
    'Skor EWS',
    'TD (mmHg)',
    'Nadi',
    'RR',
    'Suhu (°C)',
    'SpO2 (%)',
    'Oksigen',
    'Kewaspadaan / Alergi',
    'S (Situation)',
    'B (Background)',
    'A (Assessment)',
    'R (Recommendation)',
    'Tindakan Belum Selesai',
    'Status Operan',
    'Catatan Penerima',
  ];

  const bedRows = beds.map((bed) => {
    if (!bed.occupied || !bed.patient) {
      return [
        bed.roomLabel,
        bed.bedCode,
        bed.team,
        'Kosong',
        '-',
        '-',
        '-',
        '-',
        '-',
        '-',
        '-',
        '-',
        '-',
        '-',
        '-',
        '-',
        '-',
        '-',
        '-',
        '-',
        '-',
        '-',
        '-',
        '-',
        '-',
        '-',
        '-',
        '-',
        '-',
      ];
    }

    const p = bed.patient;
    const ews = calculateEwsScore(p.vitals, p.consciousness);
    const days = calculateHospitalDays(p.admittedDate, session.date);
    const konsulanStr =
      (p.consultants || [])
        .map((c) => `${c.type}: ${c.name} (${c.visited ? 'Sudah Visite' : 'Belum Visite'})`)
        .join('; ') || '-';

    const alerts: string[] = [];
    if (p.safety.hasAllergy) alerts.push(`Alergi: ${p.safety.allergyNote}`);
    if (p.safety.fallRisk === 'Tinggi') alerts.push('Risiko Jatuh Tinggi');
    if (p.safety.npoStatus) alerts.push('Puasa (NPO)');
    if (p.safety.isolation) alerts.push(`Isolasi: ${p.safety.isolationNote || 'Ya'}`);
    if (p.safety.highAlertMeds) alerts.push(`High-Alert: ${p.safety.highAlertNote || 'Ya'}`);

    return [
      bed.roomLabel,
      bed.bedCode,
      bed.team,
      'Terisi',
      p.name,
      p.mrn,
      `${p.age} th / ${p.gender}`,
      formatDateId(p.admittedDate),
      days !== null ? `Hari ke-${days}` : '-',
      p.diagnosis,
      p.dpjp,
      p.dpjpVisited ? 'Sudah Visite' : 'Belum Visite',
      konsulanStr,
      p.acuity,
      ews.score,
      `${p.vitals.systolic}/${p.vitals.diastolic}`,
      p.vitals.heartRate,
      p.vitals.respRate,
      p.vitals.temperature.toFixed(1),
      p.vitals.spo2,
      p.vitals.oxygenDetail,
      alerts.join('; ') || '-',
      p.sbar.situation,
      p.sbar.background,
      p.sbar.assessment,
      p.sbar.recommendation,
      p.sbar.pendingTasks.join('; ') || '-',
      bed.handover.verified ? 'Terverifikasi' : 'Belum',
      bed.handover.receiverNote || '-',
    ];
  });

  const wsBeds = XLSX.utils.aoa_to_sheet([bedHeaders, ...bedRows]);
  wsBeds['!cols'] = [
    { wch: 11 },
    { wch: 8 },
    { wch: 8 },
    { wch: 9 },
    { wch: 24 },
    { wch: 12 },
    { wch: 11 },
    { wch: 14 },
    { wch: 12 },
    { wch: 30 },
    { wch: 24 },
    { wch: 14 },
    { wch: 32 },
    { wch: 12 },
    { wch: 10 },
    { wch: 11 },
    { wch: 7 },
    { wch: 7 },
    { wch: 10 },
    { wch: 9 },
    { wch: 18 },
    { wch: 26 },
    { wch: 35 },
    { wch: 35 },
    { wch: 35 },
    { wch: 35 },
    { wch: 35 },
    { wch: 14 },
    { wch: 24 },
  ];
  XLSX.utils.book_append_sheet(wb, wsBeds, 'Handover 33 Bed');

  // Sheet 3: Tindakan Operan
  const taskRows: Array<Array<string | number>> = [
    ['Ruang', 'Bed', 'Pasien', 'No. RM', 'Kegawatan', 'Status Tindakan', 'Rincian Tindakan'],
  ];
  for (const bed of occupied) {
    const p = bed.patient!;
    for (const t of p.sbar.pendingTasks) {
      taskRows.push([bed.roomLabel, bed.bedCode, p.name, p.mrn, p.acuity, 'Belum Selesai', t]);
    }
    for (const t of p.sbar.completedTasks) {
      taskRows.push([bed.roomLabel, bed.bedCode, p.name, p.mrn, p.acuity, 'Sudah Selesai', t]);
    }
  }
  const wsTasks = XLSX.utils.aoa_to_sheet(taskRows);
  wsTasks['!cols'] = [
    { wch: 11 },
    { wch: 8 },
    { wch: 24 },
    { wch: 12 },
    { wch: 12 },
    { wch: 15 },
    { wch: 48 },
  ];
  XLSX.utils.book_append_sheet(wb, wsTasks, 'Tindakan Operan');

  // Sheet 4: Rekap MRS & KRS Harian
  const movementRows: Array<Array<string | number>> = [
    ['REKAP HARIAN PASIEN MRS & KRS', `Tanggal: ${formatDateId(session.date)}`],
    ['Total MRS Hari Ini', census.mrsCount, 'Total KRS Hari Ini', census.krsCount, 'Selisih Bersih', census.netChange],
    [],
    ['Jenis', 'Tanggal', 'Ruang', 'Bed', 'Nama Pasien', 'No. RM', 'Keterangan / Status Keluar', 'Sif'],
  ];
  for (const item of census.mrsList) {
    movementRows.push([
      'MRS (Masuk)',
      session.date,
      item.roomLabel,
      item.bedCode,
      item.patientName,
      item.mrn,
      item.note,
      item.shift || session.shift,
    ]);
  }
  for (const item of census.krsList) {
    movementRows.push([
      'KRS (Keluar)',
      session.date,
      item.roomLabel,
      item.bedCode,
      item.patientName,
      item.mrn,
      item.note,
      item.shift || session.shift,
    ]);
  }
  const wsMov = XLSX.utils.aoa_to_sheet(movementRows);
  wsMov['!cols'] = [
    { wch: 14 },
    { wch: 12 },
    { wch: 11 },
    { wch: 8 },
    { wch: 24 },
    { wch: 12 },
    { wch: 32 },
    { wch: 10 },
  ];
  XLSX.utils.book_append_sheet(wb, wsMov, 'Rekap MRS & KRS');

  const filename = `sakura-handover-${session.date}-sif-${session.shift.toLowerCase()}.xlsx`;
  return { wb, filename };
}

export function exportHandoverToExcel(
  beds: BedRecord[],
  session: ShiftSession,
  movements: PatientMovementEntry[]
): void {
  const { wb, filename } = buildHandoverExcelWorkbook(beds, session, movements);
  XLSX.writeFile(wb, filename);
}

export function createHandoverExcelBlob(
  beds: BedRecord[],
  session: ShiftSession,
  movements: PatientMovementEntry[]
): { blob: Blob; filename: string } {
  const { wb, filename } = buildHandoverExcelWorkbook(beds, session, movements);
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  return {
    blob: new Blob([out], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    filename,
  };
}

function buildHandoverPdfDocument(
  beds: BedRecord[],
  session: ShiftSession,
  movements: PatientMovementEntry[]
): { doc: jsPDF; filename: string } {
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
  });

  const occupied = beds.filter((b) => b.occupied && b.patient);
  const census = computeDailyCensus(beds, movements, session.date);
  const verifiedCount = occupied.filter((b) => b.handover.verified).length;

  const nextShift = getNextShiftLabel(session.shift);

  doc.setFontSize(13);
  doc.setFont('helvetica', 'bold');
  doc.text('LAPORAN SERAH TERIMA KEPERAWATAN (SBAR) — RUANGAN SAKURA', 14, 14);

  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text(
    `Tanggal: ${formatDateId(session.date)} (${session.date})  |  Sif: ${session.shift} -> ${nextShift}  |  Okupansi: ${occupied.length}/33 Bed  |  Terverifikasi: ${verifiedCount}/${occupied.length}  |  MRS: ${census.mrsCount}  |  KRS: ${census.krsCount}`,
    14,
    20
  );
  doc.text(
    `Sif Berjalan (${session.shift}) — Kashift: ${session.kashift || '-'}  |  Perawat Pelaksana 1: ${session.perawatPelaksana1 || '-'}  |  Perawat Pelaksana 2: ${session.perawatPelaksana2 || '-'}`,
    14,
    25
  );
  doc.text(
    `Sif Berikutnya (${nextShift}) — Kashift: ${session.nextKashift || '-'}  |  Perawat Pelaksana 1: ${session.nextPerawatPelaksana1 || '-'}  |  Perawat Pelaksana 2: ${session.nextPerawatPelaksana2 || '-'}`,
    14,
    30
  );

  let startY = 34;
  if (session.generalWardNote.trim()) {
    const noteLines = doc.splitTextToSize(
      `Catatan Ruangan: ${session.generalWardNote.trim()}`,
      268
    );
    doc.text(noteLines, 14, 35);
    startY = 35 + noteLines.length * 4 + 2;
  }

  const tableBody = beds.map((bed) => {
    if (!bed.occupied || !bed.patient) {
      return [
        `${bed.roomLabel}\n${bed.bedCode}`,
        'Kosong',
        `${bed.roomType} · ${bed.team}`,
        '-',
        '-',
        '-',
      ];
    }

    const p = bed.patient;
    const ews = calculateEwsScore(p.vitals, p.consciousness);
    const konsulanLines = (p.consultants || []).map(
      (c) => `${c.type}: ${c.name} (${c.visited ? 'Sudah Visite' : 'Belum'})`
    );

    const patientCell = [
      p.name,
      `${p.mrn} · ${p.age}th/${p.gender}`,
      `Masuk: ${formatDateId(p.admittedDate)}`,
      formatHospitalDays(p.admittedDate, session.date),
    ].join('\n');

    const doctorCell = [
      p.diagnosis,
      `DPJP: ${p.dpjp} (${p.dpjpVisited ? 'Sudah Visite' : 'Belum Visite'})`,
      ...konsulanLines,
    ].join('\n');

    const ttvCell = [
      `${p.acuity} (EWS ${ews.score})`,
      `TD ${p.vitals.systolic}/${p.vitals.diastolic}`,
      `N ${p.vitals.heartRate} · RR ${p.vitals.respRate}`,
      `S ${p.vitals.temperature.toFixed(1)}°C · SpO2 ${p.vitals.spo2}%`,
    ].join('\n');

    const sbarParts = [
      `S: ${p.sbar.situation}`,
      `B: ${p.sbar.background}`,
      `A: ${p.sbar.assessment}`,
      `R: ${p.sbar.recommendation}`,
    ];
    if (p.safety.hasAllergy) sbarParts.unshift(`ALERGI: ${p.safety.allergyNote}`);
    if (p.sbar.pendingTasks.length > 0) {
      sbarParts.push(`Belum Selesai: ${p.sbar.pendingTasks.join('; ')}`);
    }

    return [
      `${bed.roomLabel}\n${bed.bedCode}`,
      patientCell,
      doctorCell,
      ttvCell,
      sbarParts.join('\n'),
      bed.handover.verified ? 'Terverifikasi' : 'Belum',
    ];
  });

  autoTable(doc, {
    startY,
    head: [['Ruang / Bed', 'Pasien & Tgl Masuk', 'Diagnosa & Visite Dokter', 'Status & TTV', 'SBAR & Tindakan Belum Selesai', 'Operan']],
    body: tableBody,
    theme: 'grid',
    styles: {
      fontSize: 7.2,
      cellPadding: 2,
      valign: 'top',
      overflow: 'linebreak',
      textColor: [30, 41, 59],
    },
    headStyles: {
      fillColor: [15, 118, 110],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.5,
    },
    columnStyles: {
      0: { cellWidth: 22, fontStyle: 'bold' },
      1: { cellWidth: 42 },
      2: { cellWidth: 54 },
      3: { cellWidth: 34 },
      4: { cellWidth: 98 },
      5: { cellWidth: 20 },
    },
    didParseCell: (data) => {
      if (data.section === 'body') {
        const bed = beds[data.row.index];
        if (!bed?.occupied) {
          data.cell.styles.textColor = [148, 163, 184];
        } else if (bed.patient?.acuity === 'Kritis') {
          data.cell.styles.fillColor = [254, 242, 242];
        }
      }
    },
  });

  // Append MRS & KRS Daily Table if any entries exist
  if (census.mrsList.length > 0 || census.krsList.length > 0) {
    const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 180;
    const nextY = finalY > 165 ? 16 : finalY + 8;
    if (finalY > 165) doc.addPage();

    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.text(
      `Rekap Harian Pasien MRS (${census.mrsCount}) & KRS (${census.krsCount}) — ${formatDateId(session.date)}`,
      14,
      nextY
    );

    const movBody = [
      ...census.mrsList.map((m) => [
        'MRS (Masuk)',
        `${m.roomLabel} · ${m.bedCode}`,
        m.patientName,
        m.mrn,
        m.note,
        m.shift || session.shift,
      ]),
      ...census.krsList.map((m) => [
        'KRS (Keluar)',
        `${m.roomLabel} · ${m.bedCode}`,
        m.patientName,
        m.mrn,
        m.note,
        m.shift || session.shift,
      ]),
    ];

    autoTable(doc, {
      startY: nextY + 3,
      head: [['Jenis', 'Ruang / Bed', 'Nama Pasien', 'No. RM', 'Keterangan', 'Sif']],
      body: movBody,
      theme: 'grid',
      styles: { fontSize: 7.5, cellPadding: 2 },
      headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255] },
    });
  }

  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `Ruangan Sakura · Dicetak/Diunduh pada ${formatDateId(session.date)} · Halaman ${i} dari ${pageCount}`,
      14,
      doc.internal.pageSize.getHeight() - 6
    );
  }

  const filename = `sakura-handover-${session.date}-sif-${session.shift.toLowerCase()}.pdf`;
  return { doc, filename };
}

export function exportHandoverToPdf(
  beds: BedRecord[],
  session: ShiftSession,
  movements: PatientMovementEntry[]
): void {
  const { doc, filename } = buildHandoverPdfDocument(beds, session, movements);
  doc.save(filename);
}

export function createHandoverPdfBlob(
  beds: BedRecord[],
  session: ShiftSession,
  movements: PatientMovementEntry[]
): { blob: Blob; filename: string } {
  const { doc, filename } = buildHandoverPdfDocument(beds, session, movements);
  return {
    blob: doc.output('blob'),
    filename,
  };
}

export function exportDoctorSheetsToExcel(
  groups: DoctorSheetGroup[],
  session: ShiftSession
): void {
  const wb = XLSX.utils.book_new();
  const rows: Array<Array<string | number>> = [
    [
      'Dokter',
      'Peran',
      'Status Visite',
      'Ruang',
      'Bed',
      'Nama Pasien',
      'No. RM',
      'Tgl Masuk',
      'Hari Rawat',
      'Diagnosa Medis',
      'Kegawatan',
      'Skor EWS',
      'TTV Ringkas',
      'Rekomendasi (R)',
      'Tindakan Belum Selesai',
    ],
  ];

  for (const g of groups) {
    for (const { bed, role, visited } of g.entries) {
      const p = bed.patient!;
      const ews = calculateEwsScore(p.vitals, p.consciousness);
      rows.push([
        g.doctorName,
        role === 'DPJP' ? 'DPJP Utama' : role,
        visited ? 'Sudah Visite' : 'Belum Visite',
        bed.roomLabel,
        bed.bedCode,
        p.name,
        p.mrn,
        formatDateId(p.admittedDate),
        formatHospitalDays(p.admittedDate, session.date),
        p.diagnosis,
        p.acuity,
        ews.score,
        `TD ${p.vitals.systolic}/${p.vitals.diastolic}, N ${p.vitals.heartRate}, RR ${p.vitals.respRate}, S ${p.vitals.temperature.toFixed(1)}°C, SpO2 ${p.vitals.spo2}%`,
        p.sbar.recommendation,
        p.sbar.pendingTasks.join('; ') || '-',
      ]);
    }
  }

  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [
    { wch: 24 },
    { wch: 15 },
    { wch: 14 },
    { wch: 11 },
    { wch: 8 },
    { wch: 22 },
    { wch: 12 },
    { wch: 14 },
    { wch: 14 },
    { wch: 28 },
    { wch: 12 },
    { wch: 10 },
    { wch: 38 },
    { wch: 36 },
    { wch: 34 },
  ];
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet Visite Dokter');
  XLSX.writeFile(wb, `sakura-sheet-dokter-${session.date}-sif-${session.shift.toLowerCase()}.xlsx`);
}

export function exportDoctorSheetsToPdf(
  groups: DoctorSheetGroup[],
  session: ShiftSession
): void {
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
  });

  doc.setFontSize(13);
  doc.setFont('helvetica', 'bold');
  doc.text('SHEET VISITE DOKTER (DPJP, KONSULAN & RAWAT BERSAMA) — RUANGAN SAKURA', 14, 14);

  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text(
    `Tanggal: ${formatDateId(session.date)}  |  Sif: ${session.shift}  |  Kashift: ${session.kashift || '-'}  |  Perawat Pelaksana: ${[session.perawatPelaksana1, session.perawatPelaksana2].filter(Boolean).join(', ') || '-'}`,
    14,
    20
  );

  const body: Array<Array<string>> = [];
  for (const g of groups) {
    for (const { bed, role, visited } of g.entries) {
      const p = bed.patient!;
      const ews = calculateEwsScore(p.vitals, p.consciousness);
      body.push([
        g.doctorName,
        role === 'DPJP' ? 'DPJP Utama' : role,
        visited ? 'Sudah Visite' : 'Belum Visite',
        `${bed.roomLabel}\n${bed.bedCode}`,
        `${p.name}\n${p.mrn} · Masuk ${formatDateId(p.admittedDate)}\n${formatHospitalDays(p.admittedDate, session.date)}`,
        p.diagnosis,
        `${p.acuity} (EWS ${ews.score})\nTD ${p.vitals.systolic}/${p.vitals.diastolic}, N ${p.vitals.heartRate}\nS ${p.vitals.temperature.toFixed(1)}°C, SpO2 ${p.vitals.spo2}%`,
        `R: ${p.sbar.recommendation}${p.sbar.pendingTasks.length > 0 ? `\nBelum Selesai: ${p.sbar.pendingTasks.join('; ')}` : ''}`,
      ]);
    }
  }

  autoTable(doc, {
    startY: 25,
    head: [['Dokter', 'Peran', 'Visite', 'Ruang / Bed', 'Pasien', 'Diagnosa', 'Status & TTV', 'Rencana & Tindakan']],
    body,
    theme: 'grid',
    styles: { fontSize: 7.2, cellPadding: 2, valign: 'top', overflow: 'linebreak' },
    headStyles: { fillColor: [15, 118, 110], textColor: [255, 255, 255], fontStyle: 'bold' },
    columnStyles: {
      0: { cellWidth: 34, fontStyle: 'bold' },
      1: { cellWidth: 20 },
      2: { cellWidth: 20 },
      3: { cellWidth: 20 },
      4: { cellWidth: 44 },
      5: { cellWidth: 38 },
      6: { cellWidth: 34 },
      7: { cellWidth: 60 },
    },
  });

  doc.save(`sakura-sheet-dokter-${session.date}-sif-${session.shift.toLowerCase()}.pdf`);
}
