import { Schema, Document, model, Types } from 'mongoose';

export interface IService {
    name: string;
    description: string;
    icon: string;
    category: string;
    price: number;
    pricing_model?: 'FIXED' | 'QUOTE';
    included_items?: string;
    discount_full_payment?: number;
    technician_payout?: number;
    technician_percentage?: number;
    platform_percentage?: number;
    allow_partial_payment?: boolean;
    partial_payment_percentage?: number;
    target_audience?: 'ALL' | 'PF' | 'PJ';
    status: 'ACTIVE' | 'INACTIVE';
    company_id?: Types.ObjectId;
    createdAt: Date;
    updatedAt: Date;
}

export interface IServiceDocument extends IService, Document {}

const ServiceSchema = new Schema<IServiceDocument>(
    {
        name: { type: String, required: true },
        description: { type: String, required: true },
        icon: { type: String, required: true },
        category: { type: String, required: true },
        price: { type: Number, required: true },
        pricing_model: { type: String, enum: ['FIXED', 'QUOTE'], default: 'FIXED' },
        included_items: { type: String, default: '' },
        discount_full_payment: { type: Number, default: 5 },
        technician_payout: { type: Number, default: 0 },
        technician_percentage: { type: Number, default: 60 },
        platform_percentage: { type: Number, default: 40 },
        allow_partial_payment: { type: Boolean, default: true },
        partial_payment_percentage: { type: Number, default: 30 },
        target_audience: { type: String, enum: ['ALL', 'PF', 'PJ'], default: 'ALL' },
        status: { type: String, enum: ['ACTIVE', 'INACTIVE'], default: 'ACTIVE' },
        company_id: { type: Schema.Types.ObjectId, ref: 'Company', required: false }
    },
    {
        timestamps: true
    }
);

export const Service = model<IServiceDocument>('Service', ServiceSchema);
export default Service;
