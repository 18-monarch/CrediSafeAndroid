import { validate as isUuid, v5 as uuidv5 } from 'uuid';

const VEHICLE_NAMESPACE = '97f4f63b-7d76-4b0d-bf88-2d2b91c04f1a';
const VEHICLE_TYPES = new Set(['car', 'bike', 'scooter', 'other']);

export interface AndroidVehicleInput {
  id: string;
  make: string;
  model: string;
  makeModel: string;
  registrationNumber: string | null;
  vehicleType: 'car' | 'bike' | 'scooter' | 'other';
  isPrimary: boolean;
}

function clean(value: unknown, max: number): string {
  return typeof value === 'string'
    ? value.trim().replace(/[\u0000-\u001f\u007f]/g, '').slice(0, max)
    : '';
}

export function normalizeAndroidVehicle(value: any): AndroidVehicleInput | null {
  const id = String(value?.id ?? '');
  if (!isUuid(id)) return null;

  const explicitMake = clean(value?.make, 50);
  const explicitModel = clean(value?.model, 60);
  const makeModel = clean(value?.makeModel, 100) || [explicitMake, explicitModel].filter(Boolean).join(' ');
  if (makeModel.length < 2 || makeModel.length > 100) return null;

  const parts = makeModel.split(/\s+/, 2);
  const make = explicitMake || parts[0] || '';
  const model = explicitModel || makeModel.slice(make.length).trim();
  if (!make || !model) return null;

  const registrationRaw = clean(value?.registrationNumber, 20).toUpperCase();
  const registrationNumber = registrationRaw || null;
  if (registrationNumber && (registrationNumber.length < 4 || !/^[A-Z0-9 -]+$/.test(registrationNumber))) {
    return null;
  }

  const vehicleType = String(value?.vehicleType ?? 'other').toLowerCase();
  if (!VEHICLE_TYPES.has(vehicleType)) return null;

  return {
    id,
    make,
    model,
    makeModel,
    registrationNumber,
    vehicleType: vehicleType as AndroidVehicleInput['vehicleType'],
    isPrimary: value?.isPrimary === true,
  };
}

/** Stable per-user identity makes repeated website vehicle saves idempotent. */
export function websiteVehicleExternalId(userId: string, registrationNumber: string): string {
  return uuidv5(`${userId}:${registrationNumber.trim().toUpperCase()}`, VEHICLE_NAMESPACE);
}
