import type {
  Case,
  CaseDocumentListItem,
  Client,
  DamageItem,
  DisbursementItem,
  FirmSettings,
  Hospital,
  Insurer,
  MedicalExpert,
} from '@prisma/client';

export type FullCaseData = Case & {
  client: Client;
  hospital: Hospital | null;
  insurer: Insurer | null;
  medicalExpert: MedicalExpert | null;
  damages: DamageItem[];
  disbursements: DisbursementItem[];
  caseDocuments: CaseDocumentListItem[];
};

export interface TemplateContext {
  firm: FirmSettings;
  caseData: FullCaseData;
  signatureDataUri?: string | null;
  letterDate?: Date;
}

function escapeHtml(value: string | null | undefined): string {
  if (!value) return '';
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatLongDate(date: Date | null | undefined): string {
  if (!date) return '____________________';
  return date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function formatShortDotDate(date: Date | null | undefined): string {
  if (!date) return '________';
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const yy = String(date.getFullYear()).slice(-2);
  return `${dd}.${mm}.${yy}`;
}

function formatMoney(amount: unknown, toBeAssessed = false): string {
  if (toBeAssessed || amount === null || amount === undefined) {
    return '$to be assessed';
  }
  const num = Number(amount);
  if (Number.isNaN(num)) return '$to be assessed';
  return `$ ${num.toLocaleString('en-SG', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function baseStyles(): string {
  return `
    @page {
      size: A4;
      margin: 18mm 20mm 18mm 20mm;
    }
    * { box-sizing: border-box; }
    body {
      font-family: Arial, Helvetica, sans-serif;
      font-size: 10.5pt;
      line-height: 1.42;
      color: #111;
      margin: 0;
      padding: 0;
    }
    .letterhead {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 3px double #333;
      padding-bottom: 10px;
      margin-bottom: 16px;
    }
    .firm-title {
      font-family: "Times New Roman", Georgia, serif;
      font-size: 16pt;
      letter-spacing: 0.5px;
      color: #222;
    }
    .firm-title .big { font-size: 22pt; font-weight: bold; }
    .firm-sub {
      font-size: 8.5pt;
      color: #444;
      letter-spacing: 0.4px;
      margin-top: 2px;
    }
    .firm-contact {
      font-size: 8.5pt;
      line-height: 1.35;
      color: #333;
      text-align: left;
    }
    .ref-table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 14px;
      font-size: 10pt;
    }
    .ref-table td { padding: 2px 0; vertical-align: top; }
    .ref-label { width: 90px; }
    .ref-colon { width: 18px; }
    .subject {
      font-weight: bold;
      text-decoration: underline;
      margin: 14px 0;
      text-transform: uppercase;
    }
    p { margin: 0 0 11px 0; text-align: justify; }
    .page-break { page-break-before: always; }
    .bottom-rule {
      border-top: 3px double #333;
      margin-top: 28px;
      padding-top: 6px;
    }
    .signature-img {
      height: 46px;
      object-fit: contain;
      display: block;
      margin: 8px 0 4px 0;
    }
    .mlc-script {
      font-family: "Brush Script MT", "Segoe Script", cursive;
      font-size: 24pt;
      line-height: 1;
      margin: 10px 0 4px 0;
      color: #222;
    }
    table.grid {
      width: 100%;
      border-collapse: collapse;
      margin: 10px 0 14px 0;
      font-size: 10pt;
    }
    table.grid th, table.grid td {
      border: 1px solid #333;
      padding: 4px 8px;
      text-align: left;
      vertical-align: top;
    }
    .amt-table {
      width: 100%;
      border-collapse: collapse;
      margin: 6px 0 12px 0;
    }
    .amt-table td { padding: 2px 0; vertical-align: top; }
    .amt-val { text-align: right; width: 150px; white-space: nowrap; }
    .cont-header {
      font-size: 9pt;
      font-weight: bold;
      color: #444;
      margin-bottom: 14px;
    }
    .page-num { text-align: center; font-size: 9.5pt; margin-bottom: 10px; }
  `;
}

function renderLetterhead(firm: FirmSettings): string {
  const words = firm.firmName.toUpperCase().split(/\s+/);
  const styledName = words
    .map((w) => `<span class="big">${escapeHtml(w[0])}</span>${escapeHtml(w.slice(1))}`)
    .join(' ');

  return `
    <div class="letterhead">
      <div>
        <div class="firm-title">${styledName}</div>
        <div class="firm-sub">${escapeHtml(firm.firmSubtitle.toUpperCase())}</div>
        <div class="firm-sub"><em>UEN NO. ${escapeHtml(firm.uenNumber)}</em></div>
      </div>
      <div class="firm-contact">
        <div>${escapeHtml(firm.addressLine1)}</div>
        <div>${escapeHtml(firm.addressLine2)}</div>
        <div>${escapeHtml(firm.postalCode)}</div>
        <div>Tel: ${escapeHtml(firm.telephone)}</div>
        <div>Fax: ${escapeHtml(firm.fax)}</div>
        <div><em>E-mail: ${escapeHtml(firm.email)}</em></div>
      </div>
    </div>
  `;
}

function renderSignatureBlock(
  firm: FirmSettings,
  signatureDataUri?: string | null,
  includeEncs = false
): string {
  const sig = signatureDataUri
    ? `<img src="${signatureDataUri}" class="signature-img" alt="Signature" />`
    : `<div class="mlc-script">Mlc</div>`;
  return `
    <div style="margin-top: 18px;">
      <div>Yours faithfully,</div>
      ${sig}
      <div style="font-weight: bold;">M/S ${escapeHtml(firm.firmName.toUpperCase())}</div>
      ${includeEncs ? '<div>Encs</div>' : ''}
    </div>
  `;
}

function wrapDocument(title: string, bodyHtml: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(title)}</title>
  <style>${baseStyles()}</style>
</head>
<body>${bodyHtml}</body>
</html>`;
}

export function renderThankYouLetter({ firm, caseData, letterDate }: TemplateContext): string {
  const dateStr = formatLongDate(letterDate || new Date());
  const accDate = formatShortDotDate(caseData.accidentDate);
  const roleLabel = caseData.clientRole.replace(/_/g, ' ');
  const clientVeh = caseData.clientVehicleNo ? `(${escapeHtml(caseData.clientVehicleNo)})` : '';
  const thirdVeh = escapeHtml(caseData.thirdPartyVehicleNo || '________');

  const body = `
    ${renderLetterhead(firm)}
    <table class="ref-table">
      <tr><td class="ref-label">Your ref</td><td class="ref-colon">:</td><td>${escapeHtml(caseData.yourRef)}</td></tr>
      <tr><td class="ref-label">Our ref</td><td class="ref-colon">:</td><td>${escapeHtml(caseData.ourRef)}</td></tr>
    </table>
    <p style="margin-bottom: 14px;">${escapeHtml(dateStr)}</p>
    <p style="margin-bottom: 14px;">
      <strong>${escapeHtml(caseData.client.fullName)}</strong><br/>
      ${escapeHtml(caseData.client.address)}<br/>
      ${escapeHtml(caseData.client.postalCode)}
    </p>
    <p>Dear Sirs / Madam,</p>
    <div class="subject">
      ACCIDENT ON ${accDate} ALONG ${escapeHtml(caseData.accidentLocation)} INVOLVING ${escapeHtml(roleLabel)} ${clientVeh} AND MOTOR VEHICLE ${thirdVeh}
    </div>
    <p>Thank you for appointing <strong>${escapeHtml(firm.firmName)}</strong> to act for you in respect of your accident claim.</p>
    <p>Please be assured that we will assist you in pursuing your claim and will keep you informed of any material developments.</p>
    <p>As we are representing you in this matter, please do not engage, appoint or entertain any other law firm, claims consultant, workshop representative or third party concerning this accident. If anyone contacts you regarding your claim, kindly refer them to us and inform us immediately.</p>
    <p>When contacting our office for any enquiry or update, please quote our file reference number stated above. This will enable us to locate your file and assist you promptly.</p>
    <p>Thank you for your cooperation and trust in our firm.</p>
    <p style="margin-top: 22px; font-weight: bold;">THIS IS A COMPUTER GENERATED DOCUMENT. NO SIGNATURE IS REQUIRED.</p>
    <div class="bottom-rule"></div>
  `;

  return wrapDocument(`Thank You Letter - ${caseData.ourRef}`, body);
}

export function renderWarrantToActAndWarning({
  firm,
  caseData,
  letterDate,
}: TemplateContext): string {
  const { client } = caseData;
  const accDate = formatShortDotDate(caseData.accidentDate);
  const accDateTime = caseData.accidentTime ? `${accDate} at ${caseData.accidentTime}` : accDate;
  const dateStr = formatLongDate(letterDate || new Date());
  const priorText = client.hasPriorClaim
    ? `<strong>Yes</strong> (Date: ${escapeHtml(client.priorClaimDate || '______')}, Law Firm: ${escapeHtml(client.priorClaimLawFirm || '______')})`
    : 'No';

  const page1 = `
    <div style="text-align: center; margin-bottom: 14px;">
      <div class="firm-title">${escapeHtml(firm.firmName.toUpperCase())}</div>
      <div class="firm-sub">${escapeHtml(firm.firmSubtitle.toUpperCase())} &bull; UEN NO. ${escapeHtml(firm.uenNumber)}</div>
      <div class="firm-sub">${escapeHtml(firm.addressLine1)} ${escapeHtml(firm.addressLine2)}, ${escapeHtml(firm.postalCode)}</div>
      <h2 style="margin: 10px 0 4px 0; font-size: 14pt; letter-spacing: 1px;">WARRANT TO ACT</h2>
    </div>

    <p style="margin-bottom: 6px;">In the matter of the following accident :-</p>
    <table class="ref-table" style="margin-bottom: 10px;">
      <tr><td style="width: 210px;">DATE &amp; TIME OF ACCIDENT</td><td class="ref-colon">:</td><td>${escapeHtml(accDateTime)}</td></tr>
      <tr><td>CLIENT'S VEHICLE NO</td><td class="ref-colon">:</td><td>${escapeHtml(caseData.clientVehicleNo || '—')}</td></tr>
      <tr><td>PLACE OF ACCIDENT</td><td class="ref-colon">:</td><td>${escapeHtml(caseData.accidentLocation)}</td></tr>
      <tr><td>THIRD PARTY VEHICLE NO</td><td class="ref-colon">:</td><td>${escapeHtml(caseData.thirdPartyVehicleNo || '—')}</td></tr>
    </table>

    <p style="font-size: 10pt; line-height: 1.55;">
      I <strong><u>${escapeHtml(client.fullName)}</u></strong>
      of <u>${escapeHtml(client.address)} ${escapeHtml(client.postalCode)}</u>
      NRIC No. <strong><u>${escapeHtml(client.nric)}</u></strong> (${escapeHtml(client.icType)})
      Occupation <u>${escapeHtml(client.occupation || '____________')}</u>
      (H) <u>${escapeHtml(client.homePhone || '________')}</u>
      (MOBILE) <u>${escapeHtml(client.mobilePhone || '________')}</u>
      Email address: <u>${escapeHtml(client.email || '________________')}</u>
    </p>

    <p style="font-size: 9.8pt;">
      Hereby authorise and appoint <strong>M/S ${escapeHtml(firm.firmName.toUpperCase())}, Advocates &amp; Solicitors</strong> to be my Solicitors to act on my behalf in respect of the above matter and authorize you to do everything necessary in connection therewith for the purpose of negotiating and enter into settlement with the tortfeasor, their insurers or solicitors appointed by the tortfeasor/insurers until further notice in writing. Without Prejudice to the generality of the foregoing :-
    </p>

    <ol style="font-size: 9.3pt; padding-left: 18px; margin: 6px 0;">
      <li style="margin-bottom: 6px;">I authorize you to apply for my medical reports and consent my doctor to release my medical to you directly and authorize you to apply for all other reports, conduct all searches, forward my claim to the insurers, commence legal proceeding in my name, negotiate a settlement and agree to ratify all you do lawfully for my claim and authorize you to instruct your associates to have conduct of the whole or any part of my matter at our absolute discretion and I also agree to give instructions where required and cooperate and assist my solicitors M/S ${escapeHtml(firm.firmName.toUpperCase())} in every way possible and any failure to do so shall entitle you to discharge yourself from further acting as solicitors by 7 days notice in writing to my last provided address and render me a bill for services rendered.</li>
      <li style="margin-bottom: 6px;">I authorize you to have the settlement sum paid in favour of <strong>M/S ${escapeHtml(firm.firmName.toUpperCase())}</strong> and sent to you and authorize you to release the balance of the settlement monies to me after deducting both your total legal fees and disbursements upon issuing your bill and outstanding repair costs and survey fees due to my repairs if the vehicle is owned by me and you may pay them directly and further authorize you to take instructions from my repairers whom I have appointed as my agent in respect of my claim for vehicle damage.</li>
      <li style="margin-bottom: 6px;">I have been advised that if I was not involved in the accident or that the accident was in any way planned or staged or I was not injured or exaggerating any injury in the said accident and that I am making a fraudulent and/or exaggerated claim whether on my own accord, or on the advice of anyone else, I am committing a serious criminal offence and will face imprisonment upon conviction. I now confirm to you that I was involved in the accident and it was not staged or planned and I was injured and I am not exaggerating any injury and you are to proceed with my claim.</li>
      <li style="margin-bottom: 6px;">Have you ever made an accident claim before? ${priorText}</li>
    </ol>

    <p style="font-size: 9.5pt; margin-top: 8px;">
      I have read and understood the above and acknowledge and confirm that I have signed this Warrant To Act in front of the member of the law practice of <strong>M/S ${escapeHtml(firm.firmName.toUpperCase())}</strong>.
    </p>

    <table style="width: 100%; margin-top: 22px; font-size: 10pt;">
      <tr>
        <td style="width: 55%;">Signature: ___________________________</td>
        <td>Date: _____________________</td>
      </tr>
      <tr>
        <td style="padding-top: 18px;" colspan="2">Witness : ___________________________</td>
      </tr>
    </table>
  `;

  const page2 = `
    <div class="page-break">
      <p style="font-weight: bold; text-decoration: underline; margin-bottom: 18px;">TO WHOM IT MAY CONCERN</p>
      <p>Dear Valued Client</p>
      <div class="subject">CLAIM FOR PERSONAL INJURY COMPENSATION ARISING FROM A ROAD TRAFFIC ACCIDENT</div>
      <p>We thank for your instructions in the above matter.</p>
      <p>We write to inform that recently there is an adverse publicity in the newspapers on claim for personal injury compensation as a result of a road traffic accident because some of the insurance claims were fraudulent, i.e. the claimant was not in the motorcar at the time of the accident and/or were not injured as a result of the accident.</p>
      <p>As a result, the insurance companies have referred some of the suspicious insurance claims for personal injury to Commercial Affairs Department, Police CID (Criminal Investigation Department), for further investigations and 40 persons were subsequently charged in Court for cheating under Section 420 of the Penal Code, which carries a maximum imprisonment of 7 years because they were not in the motorcar at the time of the accident and/or were not injured as a result of the accident.</p>
      <p>We have a legal duty to warn you NOT to make a fraudulent or false insurance claim for personal injury compensation since you face imprisonment up to 7 years if you do so.</p>
      <p>We now offer you the option to withdraw your insurance personal injury claim BEFORE your claim is submitted to the insurance company. You do not have give us any reason for withdrawing your insurance claim.</p>
      <p>We advise you as your solicitors to think carefully of the contents of this letter and the legal consequences of making false insurance claims.</p>
      <p>Please sign a copy of this letter to acknowledge that you are aware of the criminal penalties of making fraudulent personal injury insurance claim.</p>
      <p style="margin-top: 18px;">Yours faithfully<br/><strong><em>M/s ${escapeHtml(firm.firmName)}</em></strong></p>

      <div style="margin-top: 32px;">
        <p>I have read and understand the contents.</p>
        <p style="margin-top: 14px;">
          NAME: ${escapeHtml(client.fullName)}<br/>
          NRIC NO: ${escapeHtml(client.nric)}<br/>
          DATE: ${escapeHtml(dateStr)}
        </p>
      </div>
    </div>
  `;

  return wrapDocument(`Warrant to Act & Warning - ${caseData.ourRef}`, page1 + page2);
}

export function renderClinicalAbstractApplication({
  firm,
  caseData,
}: TemplateContext): string {
  const { client } = caseData;
  const fromDate = formatLongDate(caseData.treatmentFrom);
  const toDate = formatLongDate(caseData.treatmentTo);
  const firmAddr = `${firm.addressLine1} ${firm.addressLine2} ${firm.postalCode}`;

  const body = `
    <h2 style="text-align: center; font-size: 13pt; margin: 0 0 22px 0;">CLINICAL ABSTRACT APPLICATION</h2>
    <p style="margin-bottom: 18px;">The Medical Director<br/>Singapore</p>
    <p style="margin-bottom: 20px;">
      Please furnish <strong><u>M/S ${escapeHtml(firm.firmName.toUpperCase())}</u></strong> of
      <u><em>${escapeHtml(firmAddr)}</em></u> with a medical report on myself.
    </p>
    <p style="margin-bottom: 18px;">
      I was treated at the Hospital/Clinic as <strong>${escapeHtml(caseData.treatmentType || 'inpatient/outpatient')}</strong> during the period
      <u>${escapeHtml(fromDate)}</u> to <u>${escapeHtml(toDate)}</u>.
      My Admission/Casualty/Outpatient No. was <u>${escapeHtml(caseData.admissionOrOutpatientNo || '__________________')}</u>.
    </p>
    <p style="margin-bottom: 18px;">
      This information is desired in connection with Compensation Claims/Insurance Claims/Shipping Company or reports/Other (specify) ________________________.
    </p>
    <p style="margin-bottom: 28px;">
      Under receipt of an application from the party mentioned you may furnish a detailed medical report whether for use in connection with litigation or for other legitimate purposes stated by such applicant.
    </p>

    <div style="margin-left: 45%; font-size: 10pt;">
      <p>Yours faithfully</p>
      <div style="margin-top: 36px; border-top: 1px solid #333; padding-top: 3px;">Signature or Thumb Print of Patient</div>
      <div style="margin-top: 20px; border-bottom: 1px solid #333; padding-bottom: 2px;">${escapeHtml(client.fullName.toUpperCase())}</div>
      <div style="font-size: 9pt;">Name in Block Letters</div>
      <div style="margin-top: 14px;">NRIC No: <u>${escapeHtml(client.nric)}</u></div>
    </div>

    <div style="margin-top: 26px; font-size: 9.5pt;">
      <div>Please cross out where not applicable</div>
      <table style="width: 100%; margin-top: 10px;">
        <tr>
          <td style="width: 45%; vertical-align: top;">
            <div style="text-decoration: underline; margin-bottom: 18px;">For Official Use Only</div>
            <div>Approval _______________________</div>
            <div style="margin-left: 70px; font-size: 8.5pt;">(Signature)</div>
            <div style="margin-top: 14px; margin-left: 70px; border-top: 1px solid #333; width: 150px; font-size: 8.5pt;">(Title)</div>
            <div style="margin-top: 18px;">Report Issued __________________</div>
            <div style="margin-left: 95px; font-size: 8.5pt;">(Date)</div>
          </td>
          <td style="vertical-align: top;">
            <div>Address: <u>${escapeHtml(client.address)} ${escapeHtml(client.postalCode)}</u></div>
            <div style="margin-top: 28px;">Witness _________________________</div>
            <div style="margin-top: 14px;">Address <u><em>${escapeHtml(firmAddr)}</em></u></div>
          </td>
        </tr>
      </table>
    </div>
  `;

  return wrapDocument(`Clinical Abstract Application - ${caseData.ourRef}`, body);
}

export function renderMedicalReportRequest({
  firm,
  caseData,
  signatureDataUri,
  letterDate,
}: TemplateContext): string {
  const dateStr = formatLongDate(letterDate || new Date());
  const accDate = formatShortDotDate(caseData.accidentDate);
  const hospital = caseData.hospital;

  const body = `
    ${renderLetterhead(firm)}
    <table class="ref-table">
      <tr><td class="ref-label">Your ref</td><td class="ref-colon">:</td><td>${escapeHtml(caseData.yourRef)}</td></tr>
      <tr><td class="ref-label">Our ref</td><td class="ref-colon">:</td><td>${escapeHtml(caseData.ourRef)}</td></tr>
    </table>
    <p style="margin-bottom: 16px;">${escapeHtml(dateStr)}</p>
    <p style="margin-bottom: 16px;">
      <strong>${escapeHtml((hospital?.department || 'MEDICAL RECORDS OFFICE').toUpperCase())}</strong><br/>
      <strong>${escapeHtml((hospital?.name || 'HOSPITAL / CLINIC').toUpperCase())}</strong><br/>
      ${escapeHtml(hospital?.address || '')}<br/>
      ${escapeHtml(hospital?.postalCode || '')}
    </p>
    <p>Dear Sirs,</p>
    <p style="font-weight: bold; text-decoration: underline; margin: 14px 0;">
      ${escapeHtml(caseData.client.fullName.toUpperCase())}<br/>
      (NRIC NO. ${escapeHtml(caseData.client.nric.toUpperCase())})
    </p>
    <p>
      We act for <strong>${escapeHtml(caseData.client.fullName.toUpperCase())}</strong>, who was injured in a road accident on ${accDate} and referred to your clinic for treatment.
    </p>
    <p>We enclose herewith the Consent Form duly executed by our client for your attention.</p>
    <p>Kindly furnish us with a medical report on our abovenamed client.</p>
    <p>We undertake to pay your usual charges thereof.</p>
    <p>Kindly let us have your early reply.</p>
    ${renderSignatureBlock(firm, signatureDataUri, false)}
    <div class="bottom-rule"></div>
  `;

  return wrapDocument(`Medical Report Request - ${caseData.ourRef}`, body);
}

export function renderLetterOfDemand({
  firm,
  caseData,
  signatureDataUri,
  letterDate,
}: TemplateContext): string {
  const dateStr = formatLongDate(letterDate || new Date());
  const accDate = formatShortDotDate(caseData.accidentDate);
  const insurer = caseData.insurer;
  const pronounObj = caseData.client.pronoun === 'HER' ? 'her' : 'his';
  const roleLabel = caseData.clientRole.toLowerCase();
  const clientVeh = escapeHtml(caseData.clientVehicleNo || '________');
  const thirdVeh = escapeHtml(caseData.thirdPartyVehicleNo || '________');

  const painDamages = caseData.damages.filter((d) => d.category === 'GENERAL_PAIN_SUFFERING');
  const earningDamages = caseData.damages.filter(
    (d) => d.category === 'GENERAL_LOSS_OF_EARNING_CAPACITY'
  );
  const specialDamages = caseData.damages.filter((d) => d.category.startsWith('SPECIAL_'));

  const painRows = painDamages
    .map(
      (d) =>
        `<tr><td style="padding-left: 28px;">- &nbsp; ${escapeHtml(d.description)}</td><td class="amt-val">${formatMoney(d.amount, d.toBeAssessed)}</td></tr>`
    )
    .join('');

  const earningRows =
    earningDamages.length > 0
      ? earningDamages
          .map(
            (d) =>
              `<tr><td style="padding-left: 20px;">${escapeHtml(d.description)}</td><td class="amt-val">${formatMoney(d.amount, d.toBeAssessed)}</td></tr>`
          )
          .join('')
      : `<tr><td style="padding-left: 20px;">Loss of earning capacity</td><td class="amt-val">$to be assessed</td></tr>`;

  const specialRows = specialDamages
    .map((d, i) => {
      const letter = String.fromCharCode(97 + i);
      return `<tr><td style="padding-left: 20px;">${letter}) &nbsp; ${escapeHtml(d.description)}</td><td class="amt-val">${formatMoney(d.amount, d.toBeAssessed)}</td></tr>`;
    })
    .join('');

  const docRows = caseData.caseDocuments
    .map(
      (doc, idx) =>
        `<tr><td>${idx + 1}.</td><td>${escapeHtml(doc.docDate)}</td><td>${escapeHtml(doc.description)}</td></tr>`
    )
    .join('');

  const disbRows = caseData.disbursements
    .map((d, i) => {
      const letter = String.fromCharCode(97 + i);
      return `<tr><td style="padding-left: 28px;">${letter}) &nbsp; ${escapeHtml(d.description)}</td><td class="amt-val">${formatMoney(d.amount, false)}</td></tr>`;
    })
    .join('');

  const expert = caseData.medicalExpert;

  const page1 = `
    ${renderLetterhead(firm)}
    <table class="ref-table">
      <tr><td class="ref-label">Your ref</td><td class="ref-colon">:</td><td>${escapeHtml(caseData.yourRef)}</td></tr>
      <tr><td class="ref-label">Our ref</td><td class="ref-colon">:</td><td>${escapeHtml(caseData.ourRef)}</td></tr>
    </table>
    <p style="margin-bottom: 14px;">${escapeHtml(dateStr)}</p>

    <table style="width: 100%; margin-bottom: 14px;">
      <tr>
        <td style="width: 55%; vertical-align: top;">
          <strong>${escapeHtml(insurer?.name || 'Insurance Ltd')}</strong><br/>
          ${escapeHtml(insurer?.address || '')}<br/>
          ${escapeHtml(insurer?.postalCode || '')}<br/>
          <strong>Attn: &nbsp; ${escapeHtml(insurer?.attentionLine || 'Manager/Motor Claims Department')}</strong>
        </td>
        <td style="text-align: center; vertical-align: top; font-weight: bold; text-decoration: underline;">
          WITHOUT PREJUDICE<br/>BY EMAIL
        </td>
      </tr>
    </table>

    <p>Dear Sirs,</p>
    <div class="subject">
      ACCIDENT ON ${accDate} ALONG ${escapeHtml(caseData.accidentLocation)} INVOLVING ${escapeHtml(caseData.clientRole)} ${clientVeh} AND MOTOR VEHICLE ${thirdVeh}
    </div>
    <p>We act for <strong>${escapeHtml(caseData.client.fullName)}</strong>, the ${escapeHtml(roleLabel)} of motor vehicle of <strong>${clientVeh}</strong>, involved in the captioned accident.</p>
    <p>We are instructed by our client, to claim damages, on ${pronounObj} behalf, in connection with a road traffic accident on <strong>${accDate}</strong> along <strong>${escapeHtml(caseData.accidentLocation)}</strong> involving <strong>${clientVeh}</strong> and motor vehicle <strong>${thirdVeh}</strong>, driven by you/your insured, at the material time.</p>
    <p>We are instructed that the accident was caused by you/your insured's negligence and/or contributory negligence in driving and management of motor vehicle <strong>${thirdVeh}</strong>. As a result of the accident, our client has sustained injuries, suffered pain and has been put to loss and expenses.</p>
    <p>We hereby, in compliance with the PIMA protocol and State Court e-Practice Directions No. 2 of 2011, give notice, of our client's intention to claim damages for personal injuries and consequential loss and expenses suffered by ${pronounObj}, against you/your insured, the driver of motor vehicle <strong>${thirdVeh}</strong>, for ${pronounObj} negligence and/or contributory negligence in driving, use and management of motor vehicle <strong>${thirdVeh}</strong> at the material time, and, if necessary, to commence legal action against your insured driver, for the same.</p>
    <p>We, also, in compliance with the PIMA protocol and Subordinate Court e-Practice Directions No. 2 of 2011 (Para 2.2) set-out the quantification of our client's claim herein as follows subject to further medical reports, medical receipts/expenses:-</p>
    <div class="bottom-rule"></div>
  `;

  const page2 = `
    <div class="page-break">
      <div class="cont-header">M/S ${escapeHtml(firm.firmName.toUpperCase())}<br/>Continuation Sheet...</div>
      <div class="page-num">-2-</div>

      <p style="font-weight: bold; text-decoration: underline;">General Damages</p>
      <p style="margin-bottom: 4px;">1. &nbsp; a) &nbsp; Pain &amp; Suffering</p>
      <table class="amt-table">${painRows}</table>

      <p style="font-weight: bold; text-decoration: underline; margin-left: 20px;">Loss of earning capacity</p>
      <table class="amt-table">${earningRows}</table>

      <p style="margin-top: 10px;">2. &nbsp;&nbsp; <strong><u>Special Damages</u></strong></p>
      <table class="amt-table">${specialRows}</table>

      <p>Please kindly note, that the above quantification is made on a without prejudice basis and we reserve our client's <strong>rights to re-quantify ${pronounObj} claim.</strong></p>
      <p><strong>Police Investigation:</strong><br/>&bull; &nbsp; ${escapeHtml(caseData.policeInvestigation)}</p>
      <p>We, also, in compliance with PIMA protocol and Subordinate Court e-Practice Directions No. 2 of 2011 (Para 2.4), forward copies of the following documents for your perusal and considerations: -</p>

      <p style="font-weight: bold; margin-bottom: 4px;">List of Documents</p>
      <table class="grid">
        <thead>
          <tr><th style="width: 45px;">No.</th><th style="width: 140px;">Date</th><th>Description</th></tr>
        </thead>
        <tbody>${docRows}</tbody>
      </table>

      <p>In compliance with the pre-action protocol under the State Courts' Practice Direction 38, we propose using one of the following medical experts as a single joint expert:</p>
      <table style="width: 100%; margin: 8px 0 12px 0;">
        <tr><th style="text-align: left;">Name of Medical Expert</th><th style="text-align: left;">Specialty</th></tr>
        <tr>
          <td>1. &nbsp; ${escapeHtml(expert?.name || '________________')}</td>
          <td>${escapeHtml(expert?.clinicName || '________________')}</td>
        </tr>
      </table>

      <p>We also take this opportunity to remind you that in compliance with para 3.6 of Subordinate Court e-Practice Directions No. 2 of 2011, your good office shall, within, <strong><em>eight (8) weeks</em></strong> from the date hereof:</p>
      <p style="padding-left: 20px;">a) Reply to us indicating whether you intend to defend our client's claim herein and provide us the reason for doing so;</p>
      <p style="padding-left: 20px;">b) State your position taken on liability and quantum with supporting documents; and</p>
      <p style="padding-left: 20px;">c) Provide us all documents in relevance to our client's claim herein and your client's defence, particularly, the following:-</p>
      <ul style="padding-left: 48px; margin: 4px 0 12px 0; font-size: 9.8pt;">
        <li>GIA reports/Police reports, together with type-written transcripts of persons involved in the accident;</li>
        <li>Traffic investigation report;</li>
        <li>Police sketch plan;</li>
        <li>Vehicle damage report;</li>
        <li>Original, colored copies of photographs of damages to vehicles;</li>
        <li>Original, colored copies of photographs of scene of accident;</li>
        <li>Coroner's Enquiry Report, if applicable;</li>
        <li>Name of all witnesses;</li>
        <li>Statement of witnesses;</li>
        <li>Video footage of accident.</li>
      </ul>

      <p>Please kindly note that we reserve our client's rights to request for cost sanctions, if the above is not complied with.</p>
      <p>In view of an amicable settlement at this stage of the intended proceedings, we render below a list of disbursements incurred as to date:-</p>
      <p style="font-weight: bold; text-decoration: underline;">Disbursements incurred as to date:-</p>
      <table class="amt-table">${disbRows}</table>

      ${renderSignatureBlock(firm, signatureDataUri, true)}
      <div class="bottom-rule"></div>
    </div>
  `;

  const page4 = `
    <div class="page-break">
      <p style="margin-bottom: 16px;">NB:</p>
      <p>Please note that we have notified your insurers. Please inform them of the claim. If your insurers are not the above-named and if you wish to claim under your insurance policy, you should immediately pass this letter and all the enclosed documents to your insurer.</p>
      <p>Please note that you or your insurer should send us an acknowledgement of receipt of this letter within 14 days of your receipt of this letter, failing which, our client will have no alternative but to commence proceedings against you without further notice to you or your insurer.</p>
      <p>Please also note that if you have a counterclaim arising out of the accident, you are also required to send us a letter giving full particulars of the counterclaim together with all relevant supporting documents within 8 weeks of your receipt of this letter.</p>
      <p>Please kindly note that we do not act for the insurer of motor vehicle <strong>${clientVeh}</strong>. Your notice of counterclaim to us is insufficient to satisfy any legal requirement on you to put the insurers of motor vehicle <strong>${clientVeh}</strong> on notice of any intended claim against the permitted hirer of motor vehicle <strong>${clientVeh}</strong>.</p>
      <div class="bottom-rule" style="margin-top: 220px;"></div>
    </div>
  `;

  return wrapDocument(`Letter of Demand - ${caseData.ourRef}`, page1 + page2 + page4);
}
