function applyGuardian(student, body) {
  const name = (body.guardianName ?? student.guardianName ?? '').trim();
  const phone = (body.guardianPhone ?? student.guardianPhone ?? '').trim().replace(/[ ()-]/g, '');
  const changed = name !== (student.guardianName || '') || phone !== (student.guardianPhone || '');
  const consent = body.guardianConsent === undefined ? !changed && student.guardianConsent === true :
    body.guardianConsent === true || body.guardianConsent === 'true';
  if (phone && !/^(?:03\d{9}|\+?[1-9]\d{7,14})$/.test(phone)) {
    return 'Enter a guardian WhatsApp number with country code or a Pakistani mobile number.';
  }
  if (consent && (!name || !phone)) return 'Enter the guardian name and WhatsApp number before enabling messages.';
  student.guardianName = name;
  student.guardianPhone = phone;
  student.guardianConsent = consent;
}

module.exports = { applyGuardian };
