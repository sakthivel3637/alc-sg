import { PrismaClient, UserRole } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  const adminPasswordHash = await bcrypt.hash('Admin@123!', 10);
  const solicitorPasswordHash = await bcrypt.hash('Lawyer@123!', 10);

  await prisma.user.upsert({
    where: { email: 'admin@mlc.com.sg' },
    update: {},
    create: {
      email: 'admin@mlc.com.sg',
      passwordHash: adminPasswordHash,
      fullName: 'Portal Administrator',
      role: UserRole.ADMIN,
    },
  });

  await prisma.user.upsert({
    where: { email: 'alia@mlc.com.sg' },
    update: {},
    create: {
      email: 'alia@mlc.com.sg',
      passwordHash: solicitorPasswordHash,
      fullName: 'Alia (Solicitor)',
      role: UserRole.SOLICITOR,
    },
  });

  await prisma.firmSettings.upsert({
    where: { id: 'default' },
    update: {},
    create: {
      id: 'default',
      firmName: 'MAGENDRAN LAW CHAMBERS',
      firmSubtitle: 'Advocates & Solicitors',
      uenNumber: '53229182D',
      addressLine1: '151 Chin Swee Road',
      addressLine2: '#06-08 Manhattan House',
      postalCode: 'Singapore 169876',
      telephone: '68353350',
      fax: '68353352',
      email: 'alia@mlc.com.sg',
      refPrefix: 'MLC',
      refSuffix: 'r',
      currentRefYear: 2026,
      nextRefSequence: 262,
    },
  });

  const hospitals = [
    {
      name: 'National University Hospital',
      department: 'Medical Records Office',
      address: '5 Lower Kent Ridge Road, Kent Ridge Wing, Level 1',
      postalCode: 'Singapore 119074',
      isNuhsGroup: true,
    },
    {
      name: 'Singapore General Hospital',
      department: 'Health Information Management Services (Medical Records Office)',
      address: 'Outram Road',
      postalCode: 'Singapore 169608',
      telephone: '+65 6372 4696',
      email: 'medicalreport@sgh.com.sg',
      isNuhsGroup: false,
    },
    {
      name: 'Tan Tock Seng Hospital',
      department: 'Medical Records Office',
      address: '11 Jalan Tan Tock Seng',
      postalCode: 'Singapore 308433',
      isNuhsGroup: false,
    },
    {
      name: 'Changi General Hospital',
      department: 'Medical Records Office',
      address: '2 Simei Street 3',
      postalCode: 'Singapore 529889',
      isNuhsGroup: false,
    },
  ];

  for (const hospital of hospitals) {
    const existing = await prisma.hospital.findFirst({
      where: { name: hospital.name },
    });
    if (!existing) {
      await prisma.hospital.create({ data: hospital });
    }
  }

  const insurers = [
    {
      name: 'Insurance Ltd',
      attentionLine: 'Manager/Motor Claims Department',
      address: '3 Anson Road, #16-00 Springleaf Tower',
      postalCode: 'Singapore 079909',
    },
    {
      name: 'Income Insurance Limited',
      attentionLine: 'Manager/Motor Claims Department',
      address: '75 Bras Basah Road, Income Centre',
      postalCode: 'Singapore 189557',
    },
    {
      name: 'AIG Asia Pacific Insurance Pte. Ltd.',
      attentionLine: 'Manager/Motor Claims Department',
      address: '78 Shenton Way, #09-16 AIG Building',
      postalCode: 'Singapore 079120',
    },
    {
      name: 'Allianz Insurance Singapore Pte. Ltd.',
      attentionLine: 'Manager/Motor Claims Department',
      address: '79 Robinson Road, #09-01 CapitaSky',
      postalCode: 'Singapore 068897',
    },
  ];

  for (const insurer of insurers) {
    const existing = await prisma.insurer.findFirst({
      where: { name: insurer.name },
    });
    if (!existing) {
      await prisma.insurer.create({ data: insurer });
    }
  }

  const experts = [
    {
      name: 'Dr. Timothy Tan',
      specialty: 'Resident Physician',
      clinicName: 'Our Family Physician Clinic & Surgery',
      address: '829 Tampines Street 81, #01-292, Singapore 520829',
      telephone: '+65 6785 0147',
      email: 'our.family.physician@gmail.com',
    },
    {
      name: 'Ortho International (Mount Elizabeth)',
      specialty: 'Orthopaedic & Sports Medicine',
      clinicName: 'Ortho International — Mount Elizabeth Medical Centre',
      address: '3 Mount Elizabeth, #10-16 Mount Elizabeth Medical Centre, Singapore 228510',
      telephone: '+65 6737 6386',
    },
    {
      name: 'Ortho International (Gleneagles)',
      specialty: 'Neurosurgery & Orthopaedics',
      clinicName: 'Ortho International — Gleneagles Hospital Annexe',
      address: '6A Napier Road, #02-42 Gleneagles Hospital Annexe, Singapore 258500',
      telephone: '+65 6476 7266',
    },
    {
      name: 'Raffles Orthopaedic Centre',
      specialty: 'Orthopaedic Surgery',
      clinicName: 'Raffles Hospital — Raffles Specialist Centre',
      address: '585 North Bridge Road, Level 12, Singapore 188770',
      telephone: '+65 6311 2310',
    },
  ];

  for (const expert of experts) {
    const existing = await prisma.medicalExpert.findFirst({
      where: { name: expert.name },
    });
    if (!existing) {
      await prisma.medicalExpert.create({ data: expert });
    }
  }

  console.log('Seed completed successfully.');
}

main()
  .catch((e) => {
    console.error('Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
