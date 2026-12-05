import { Request, Response, NextFunction } from 'express';
import Service from '../models/service.model';

export class ServiceController {
    static async list(req: Request, res: Response, next: NextFunction) {
        try {
            const filter: any = {};
            if (req.query.company_id) {
                filter.company_id = req.query.company_id;
            }
            if (req.query.target_audience && req.query.target_audience !== 'ALL') {
                filter.target_audience = { $in: [req.query.target_audience, 'ALL'] };
            }
            const services = await Service.find(filter).sort({ createdAt: -1 });
            return res.status(200).json({
                success: true,
                data: services
            });
        } catch (e: any) {
            next(e);
        }
    }

    static async create(req: Request, res: Response, next: NextFunction) {
        try {
            const { 
                name, description, icon, category, price, status, company_id, 
                technician_payout, target_audience, pricing_model, included_items, discount_full_payment 
            } = req.body;

            const calcPayout = (technician_payout !== undefined && technician_payout !== null && technician_payout !== '')
                ? Number(technician_payout)
                : Math.round(Number(price || 0) * 0.60 * 100) / 100;

            const service = new Service({
                name,
                description,
                icon,
                category,
                price: Number(price) || 0,
                pricing_model: pricing_model || 'FIXED',
                included_items: included_items || '',
                discount_full_payment: discount_full_payment !== undefined ? Number(discount_full_payment) : 5,
                technician_payout: calcPayout,
                target_audience: target_audience || 'ALL',
                status: status || 'ACTIVE',
                company_id
            });

            await service.save();
            return res.status(201).json({
                success: true,
                data: service
            });
        } catch (e: any) {
            next(e);
        }
    }

    static async get(req: Request, res: Response, next: NextFunction) {
        try {
            const service = await Service.findById(req.params.id);
            if (!service) {
                req.errorStatus = 404;
                throw new Error('Service not found');
            }
            return res.status(200).json({
                success: true,
                data: service
            });
        } catch (e: any) {
            next(e);
        }
    }

    static async update(req: Request, res: Response, next: NextFunction) {
        try {
            const { 
                name, description, icon, category, price, status, company_id, 
                technician_payout, target_audience, pricing_model, included_items, discount_full_payment 
            } = req.body;

            const calcPayout = (technician_payout !== undefined && technician_payout !== null && technician_payout !== '')
                ? Number(technician_payout)
                : Math.round(Number(price || 0) * 0.60 * 100) / 100;

            const updateData: any = {
                name,
                description,
                icon,
                category,
                price: Number(price) || 0,
                pricing_model: pricing_model || 'FIXED',
                included_items: included_items || '',
                discount_full_payment: discount_full_payment !== undefined ? Number(discount_full_payment) : 5,
                technician_payout: calcPayout,
                target_audience: target_audience || 'ALL',
                status: status || 'ACTIVE',
                company_id
            };

            const service = await Service.findByIdAndUpdate(
                req.params.id,
                updateData,
                { new: true, runValidators: true }
            );

            if (!service) {
                req.errorStatus = 404;
                throw new Error('Service not found');
            }

            return res.status(200).json({
                success: true,
                data: service
            });
        } catch (e: any) {
            next(e);
        }
    }

    static async delete(req: Request, res: Response, next: NextFunction) {
        try {
            const service = await Service.findByIdAndDelete(req.params.id);
            if (!service) {
                req.errorStatus = 404;
                throw new Error('Service not found');
            }
            return res.status(200).json({
                success: true,
                data: null
            });
        } catch (e: any) {
            next(e);
        }
    }
}
