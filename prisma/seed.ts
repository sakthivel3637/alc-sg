import { PrismaClient, UserRole } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  const adminPasswordHash = await bcrypt.hash('Admin@123!', 10);
  const solicitorPasswordHash = await bcrypt.hash('Lawyer@123!', 10);

  await prisma.user.upsert({
    where: { email: 'admin@alc.com.sg' },
    update: {},
    create: {
      email: 'admin@alc.com.sg',
      passwordHash: adminPasswordHash,
      fullName: 'Portal Administrator',
      role: UserRole.ADMIN,
    },
  });

  await prisma.user.upsert({
    where: { email: 'alia@alc.com.sg' },
    update: {},
    create: {
      email: 'alia@alc.com.sg',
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
      email: 'alia@alc.com.sg',
      refPrefix: 'ALC',
      refSuffix: 'r',
      currentRefYear: 2026,
      nextRefSequence: 262,
    },
  });

  const existingHospital = await prisma.hospital.findFirst({
    where: { name: 'National University Hospital' },
  });
  if (!existingHospital) {
    await prisma.hospital.create({
      data: {
        name: 'National University Hospital',
        department: 'Medical Records Office',
        address: '5 Lower Kent Ridge Road, Kent Ridge Wing, Level 1',
        postalCode: 'Singapore 119074',
        isNuhsGroup: true,
      },
    });
  }

  const existingInsurer = await prisma.insurer.findFirst({
    where: { name: 'Insurance Ltd' },
  });
  if (!existingInsurer) {
    await prisma.insurer.create({
      data: {
        name: 'Insurance Ltd',
        attentionLine: 'Manager/Motor Claims Department',
        address: '3 Anson Road, #16-00 Springleaf Tower',
        postalCode: 'Singapore 079909',
      },
    });
  }

  const existingExpert = await prisma.medicalExpert.findFirst({
    where: { name: 'Dr. Timothy Tan' },
  });
  if (!existingExpert) {
    await prisma.medicalExpert.create({
      data: {
        name: 'Dr. Timothy Tan',
        specialty: 'Resident Physician',
        clinicName: 'Our Family Physician Clinic & Surgery',
        address: '829 Tampines Street 81, #01-292, Singapore 520829',
        telephone: '+65 6785 0147',
        email: 'our.family.physician@gmail.com',
      },
    });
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
