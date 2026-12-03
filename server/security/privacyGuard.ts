// Deterministic PII / PHI Egress Scanner & Redactor for PROJECT C.U.R.E.
// Prevents accidental transmission of patient-identifiable data (HIPAA Safe Harbor patterns)
// to external cloud AI providers without explicit authorization.

export interface PrivacyDetection {
  category:
    | 'ssn'
    | 'medical_record_number'
    | 'email_address'
    | 'phone_number'
    | 'date_of_birth'
    | 'patient_name_field'
    | 'ip_address';
  count: number;
  severity: 'high' | 'medium';
  sampleRedacted: string;
}

export interface PrivacyScanResult {
  hasSensitiveData: boolean;
  highRiskDetected: boolean;
  totalFindings: number;
  detections: PrivacyDetection[];
  redactedText: string;
}

const RULES: Array<{
  category: PrivacyDetection['category'];
  severity: PrivacyDetection['severity'];
  regex: RegExp;
  replacement: string;
}> = [
  {
    category: 'ssn',
    severity: 'high',
    regex: /\b\d{3}-\d{2}-\d{4}\b/g,
    replacement: '[REDACTED_SSN]',
  },
  {
    category: 'medical_record_number',
    severity: 'high',
    regex: /\b(?:MRN|Medical\s*Record\s*(?:No|Number|#)?)\s*[:=#-]?\s*[A-Z0-9-]{5,16}\b/gi,
    replacement: '[REDACTED_MRN]',
  },
  {
    category: 'date_of_birth',
    severity: 'high',
    regex: /\b(?:DOB|Date\s*of\s*Birth|Birth\s*Date)\s*[:=#-]?\s*(?:\d{1,4}[-/]\d{1,2}[-/]\d{1,4}|[A-Z][a-z]{2,8}\s+\d{1,2},?\s+\d{4})\b/gi,
    replacement: '[REDACTED_DOB]',
  },
  {
    category: 'patient_name_field',
    severity: 'high',
    regex: /\b(?:Patient\s*Name|Full\s*Name|Subject\s*Name)\s*[:=-]\s*[A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2}\b/g,
    replacement: '[REDACTED_PATIENT_NAME]',
  },
  {
    category: 'email_address',
    severity: 'medium',
    regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    replacement: '[REDACTED_EMAIL]',
  },
  {
    category: 'phone_number',
    severity: 'medium',
    regex: /\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b/g,
    replacement: '[REDACTED_PHONE]',
  },
  {
    category: 'ip_address',
    severity: 'medium',
    regex: /\b(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\b/g,
    replacement: '[REDACTED_IP]',
  },
];

export function scanAndRedactPhi(input: string): PrivacyScanResult {
  let redacted = String(input ?? '');
  const detections: PrivacyDetection[] = [];
  let totalFindings = 0;

  for (const rule of RULES) {
    const matches = redacted.match(rule.regex);
    if (matches && matches.length > 0) {
      totalFindings += matches.length;
      detections.push({
        category: rule.category,
        count: matches.length,
        severity: rule.severity,
        sampleRedacted: rule.replacement,
      });
      redacted = redacted.replace(rule.regex, rule.replacement);
    }
  }

  return {
    hasSensitiveData: totalFindings > 0,
    highRiskDetected: detections.some((d) => d.severity === 'high'),
    totalFindings,
    detections,
    redactedText: redacted,
  };
}
