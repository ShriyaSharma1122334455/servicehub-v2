export const UserRole = {
  CUSTOMER: 'CUSTOMER',
  PROVIDER: 'PROVIDER',
  ADMIN: 'ADMIN'
} as const;
export type UserRole = (typeof UserRole)[keyof typeof UserRole];

export const ServiceCategory = {
  CLEANING: 'Cleaning',
  PLUMBING: 'Plumbing',
  ELECTRICAL: 'Electrical',
  PEST_CONTROL: 'Pest Control'
} as const;
export type ServiceCategory = (typeof ServiceCategory)[keyof typeof ServiceCategory];

export interface User {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  phone?: string;
  address?: string;
  avatar?: string;
  rating?: number;
  isBanned?: boolean;
}

export interface ServiceOffering {
  category: ServiceCategory;
  price: number;
  description: string;
}

export interface TeamMember {
  id: string;
  name: string;
  email: string;
  avatar?: string;
  status: 'ACTIVE' | 'PENDING';
}

export interface VerificationDocument {
  id: string;
  name: string;
  type: 'ID' | 'LICENSE' | 'INSURANCE' | 'OTHER';
  url: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  uploadedAt: string;
}

export interface Provider extends User {
  role: typeof UserRole.PROVIDER;
  serviceCategory: ServiceCategory; 
  hourlyRate: number; 
  services: ServiceOffering[];
  teamMembers: TeamMember[];
  verificationDocuments: VerificationDocument[];
  rating: number;
  reviewCount: number;
  distanceKm: number;
  verified: boolean;
  bio: string;
  availabilityStatus: 'AVAILABLE' | 'BUSY' | 'OFF_DUTY';
  isBanned: boolean;
}
