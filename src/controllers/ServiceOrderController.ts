import { Request, Response, NextFunction } from 'express';
import mongoose, { Types } from 'mongoose';
import ServiceOrder from '../models/serviceorder.model';
import Company from '../models/company.model';
import Unit from '../models/unit.model';
import Address from '../models/address.model';
import Rating from '../models/rating.model';
import Service from '../models/service.model';
import { AuditService } from '../services/AuditService';
import { NotificationService } from '../services/NotificationService';
import { GeoUtils } from '../utils/GeoUtils';

export const DEFAULT_SERVICE_ORDER_POPULATE = [
    { path: 'company_id', select: 'name short_name logo_url' },
    { path: 'unit_id', select: 'name address' },
    { path: 'address_id' },
    { path: 'service_id' },
    { path: 'collaborator_id', select: 'name phone avatar_url' },
    { path: 'user_id', select: 'name email phone avatar_url' }
];

export class ServiceOrderController {
    static async list(req: Request, res: Response, next: NextFunction) {
        try {
            const filter: any = {};
            const authUser = (req as any).user;

            // Multi-tenant & Role-based automatic filtering
            if (authUser) {
                if (authUser.type === 'super_admin' || authUser.type === 'super_staff') {
                    // Super admin: Visão global irrestrita (aceita filtros opcionais via query)
                    if (req.query.company_id) {
                        filter.company_id = req.query.company_id;
                    }
                    if (req.query.collaborator_id) {
                        filter.collaborator_id = req.query.collaborator_id;
                    }
                    if (req.query.user_id) {
                        filter.user_id = req.query.user_id;
                    }
                } else if (authUser.type === 'company_owner' || (authUser.company_id && authUser.type !== 'collaborator')) {
                    // Dono ou Staff de Empresa: Estritamente restrito à sua própria empresa
                    filter.company_id = authUser.company_id;
                    if (req.query.collaborator_id) {
                        filter.collaborator_id = req.query.collaborator_id;
                    }
                    if (req.query.user_id) {
                        filter.user_id = req.query.user_id;
                    }
                } else if (authUser.type === 'collaborator') {
                    // Colaborador / Técnico:
                    if (authUser.role === 'operator' && authUser.company_id) {
                        filter.company_id = authUser.company_id;
                    } else if (req.query.available === 'true' || req.query.scope === 'radar') {
                        // Oportunidades abertas no Radar para colaboradores aceitarem
                        filter.collaborator_id = null;
                        filter.show_to_technician = true;
                        filter.current_status = { $in: ['APROVADO', 'SOLICITADO', 'DATA_SUGERIDA', 'PROPOSTO'] };
                    } else {
                        // Técnico de campo: estritamente suas próprias ordens de serviço
                        filter.collaborator_id = authUser._id;
                    }
                } else if (authUser.type === 'user') {
                    // Cliente final: somente suas próprias ordens
                    filter.user_id = authUser._id;
                }
            } else {
                // Fallback para requisições sem contexto de usuário (se houver query explícita)
                if (req.query.company_id) filter.company_id = req.query.company_id;
                if (req.query.collaborator_id) filter.collaborator_id = req.query.collaborator_id;
                if (req.query.user_id) filter.user_id = req.query.user_id;
            }

            // Filtro opcional por Unidade/Filial
            if (req.query.unit_id) {
                filter.unit_id = req.query.unit_id;
            }
            if (req.query.available === 'true') {
                filter.collaborator_id = null;
                filter.show_to_technician = true;
            }

            if (req.query.start_date || req.query.end_date) {
                filter.scheduled_date = {};
                if (req.query.start_date) {
                    filter.scheduled_date.$gte = new Date(req.query.start_date as string);
                }
                if (req.query.end_date) {
                    filter.scheduled_date.$lte = new Date(req.query.end_date as string);
                }
            }

            const orders = await ServiceOrder.find(filter)
                .populate(DEFAULT_SERVICE_ORDER_POPULATE)
                .sort({ createdAt: -1 });

            const sanitized = ServiceOrderController.sanitizeServiceOrdersForUser(orders, (req as any).user?.type);

            return res.status(200).json({
                success: true,
                data: sanitized
            });
        } catch (e: any) {
            next(e);
        }
    }

    static async create(req: Request, res: Response, next: NextFunction) {
        try {
            const { 
                company_id, unit_id, service_id, collaborator_id, scheduled_date, notes,
                observations, address_override, time_spent, km_driven, fuel_cost, zone,
                requested_by, client_price, client_price_addition, technician_price,
                contract_type, show_to_technician, proposed_date, schedule_pending_client_approval,
                images_url,
                gut_gravity, gut_urgency, gut_trend,
                address_id 
            } = req.body;
            
            const authUser = (req as any).user;
            
            // Se for cliente final (user), não deve associar a uma empresa PJ aleatória
            let finalCompanyId = company_id || authUser?.company_id || null;
            if (!finalCompanyId && authUser?.type !== 'user') {
                const matrizCompany = await Company.findOne({ is_headquarters: true });
                if (matrizCompany) finalCompanyId = matrizCompany._id;
            }
            const finalUnitId = unit_id || authUser?.unit_id || null;
            const userId = req.body.user_id || authUser?._id || null;

            // Validação de Segurança: Cliente final precisa obrigatoriamente ter endereço de atendimento ou unidade
            if ((!authUser || authUser?.type === 'user' || !finalCompanyId) && !address_id && !address_override && !finalUnitId) {
                req.errorStatus = 422;
                throw new Error('É obrigatório definir um endereço de atendimento para solicitar o serviço.');
            }

            const cleanCollaboratorId =
                collaborator_id === '' || collaborator_id === 'null' || collaborator_id === null
                    ? null
                    : collaborator_id;

            const initialStatus = req.body.current_status || (cleanCollaboratorId ? 'AGENDADO' : 'SOLICITADO');

            // Regra de Negócio: Não permite criar OS em deslocamento ou execução sem técnico atribuído
            const executionStatuses = ['EM_DESLOCAMENTO', 'CHECK_IN', 'EM_EXECUCAO', 'CONCLUIDO'];
            if (executionStatuses.includes(initialStatus) && !cleanCollaboratorId) {
                req.errorStatus = 422;
                throw new Error(`Não é possível definir o status '${initialStatus}' sem um técnico atribuído à Ordem de Serviço.`);
            }

            // Cálculo do score da matriz GUT (Padrão 1 se não fornecido)
            const gravity = Number(gut_gravity) || 1;
            const urgency = Number(gut_urgency) || 1;
            const trend = Number(gut_trend) || 1;
            const score = gravity * urgency * trend;

                        let finalServiceId = service_id;
            if (!finalServiceId || !Types.ObjectId.isValid(finalServiceId)) {
                const serviceName = req.body.service_name || req.body.title;
                let foundService = null;
                if (serviceName) {
                    foundService = await Service.findOne({ 
                        $or: [
                            { name: new RegExp(serviceName.trim(), 'i') },
                            { name: new RegExp(serviceName.trim().split(' ')[0], 'i') }
                        ]
                    });
                    if (!foundService) {
                        foundService = await Service.create({
                            name: serviceName.trim(),
                            description: req.body.observations || req.body.notes || 'Atendimento residencial e comercial sob demanda',
                            category: req.body.category || 'Geral',
                            price: Number(req.body.client_price) || 120,
                            status: 'ACTIVE'
                        });
                    }
                }
                if (!foundService) {
                    foundService = await Service.findOne({ name: /torneira|tomada|manuten/i }) || await Service.findOne();
                }
                if (foundService) {
                    finalServiceId = foundService._id;
                }
            }

            const syncedNotes = (observations || notes || '').toString().trim();

            const numClientPrice = Number(client_price) || 0;
            let finalTechPrice = Number(technician_price);
            if (!finalTechPrice || isNaN(finalTechPrice) || finalTechPrice <= 0) {
                finalTechPrice = Math.round(numClientPrice * 0.60 * 100) / 100;
            }
            const platformShare = Math.round(numClientPrice * 0.40 * 100) / 100;

            const paymentMode = req.body.payment_mode === 'PARTIAL_30' ? 'PARTIAL_30' : 'FULL';
            const paymentMethod = req.body.payment_method || 'PIX';

            let depositAmount = numClientPrice;
            let remainingAmount = 0;
            if (paymentMode === 'PARTIAL_30') {
                depositAmount = Math.round(numClientPrice * 0.30 * 100) / 100;
                remainingAmount = Math.round((numClientPrice - depositAmount) * 100) / 100;
            }

            let cardFeeAmount = 0;
            const cardFeeRate = Number(req.body.card_fee_rate) || 0.0399;
            if (paymentMethod === 'CREDIT_CARD' || paymentMethod === 'DEBIT_CARD') {
                cardFeeAmount = Math.round(depositAmount * cardFeeRate * 100) / 100;
            }
            const totalCharged = Math.round((depositAmount + cardFeeAmount) * 100) / 100;

            const order = new ServiceOrder({
                company_id: finalCompanyId,
                unit_id: finalUnitId,
                address_id: address_id || null,
                service_id: finalServiceId,
                collaborator_id: cleanCollaboratorId,
                user_id: userId,
                scheduled_date,
                current_status: initialStatus,
                timeline: [
                    {
                        status: initialStatus,
                        timestamp: new Date(),
                        notes: initialStatus === 'AGENDADO' ? 'Ordem de serviço criada e agendada.' : 'Ordem de serviço solicitada.'
                    }
                ],
                notes: syncedNotes,
                observations: syncedNotes,
                address_override: address_override || '',
                time_spent: time_spent || '',
                km_driven: km_driven || '',
                fuel_cost: fuel_cost || '',
                zone: zone || '',
                requested_by: requested_by || authUser?.name || '',
                client_price: Number(client_price) || 0,
                client_price_addition: Number(client_price_addition) || 0,
                technician_price: Number(technician_price) || 0,
                contract_type: contract_type || 'avulso',
                payment_mode: paymentMode,
                payment_method: paymentMethod,
                payment_status: paymentMode === 'PARTIAL_30' ? 'PARTIALLY_PAID' : 'PENDING',
                deposit_amount: depositAmount,
                remaining_amount: remainingAmount,
                card_fee_rate: cardFeeRate,
                card_fee_amount: cardFeeAmount,
                total_charged: totalCharged,
                platform_fee: platformShare,
                technician_fee: finalTechPrice,
                show_to_technician: !!show_to_technician,
                proposed_date: proposed_date || null,
                schedule_pending_client_approval: !!schedule_pending_client_approval,
                images_url: Array.isArray(images_url) ? images_url : [],
                gut_gravity: gravity,
                gut_urgency: urgency,
                gut_trend: trend,
                gut_score: score
            });

            await order.save();
            NotificationService.sendServiceOrderPush(order._id.toString(), order.current_status);
            const populated = await order.populate(DEFAULT_SERVICE_ORDER_POPULATE);
            const sanitized = ServiceOrderController.sanitizeServiceOrdersForUser(populated, (req as any).user?.type);
            return res.status(201).json({
                success: true,
                data: sanitized
            });
        } catch (e: any) {
            next(e);
        }
    }

    static async get(req: Request, res: Response, next: NextFunction) {
        try {
            const order = await ServiceOrder.findById(req.params.id)
                .populate(DEFAULT_SERVICE_ORDER_POPULATE);

            if (!order) {
                req.errorStatus = 404;
                throw new Error('ServiceOrder not found');
            }

            const sanitized = ServiceOrderController.sanitizeServiceOrdersForUser(order, (req as any).user?.type);

            return res.status(200).json({
                success: true,
                data: sanitized
            });
        } catch (e: any) {
            next(e);
        }
    }

    static async updateStatus(req: Request, res: Response, next: NextFunction) {
        try {
            const { status, location, notes } = req.body;

            const order = await ServiceOrder.findById(req.params.id);
            if (!order) {
                req.errorStatus = 404;
                throw new Error('ServiceOrder not found');
            }

            // Regra de Negócio: Não permite avançar para deslocamento ou execução sem técnico atribuído
            const executionStatuses = ['EM_DESLOCAMENTO', 'CHECK_IN', 'EM_EXECUCAO', 'CONCLUIDO'];
            if (executionStatuses.includes(status) && !order.collaborator_id) {
                req.errorStatus = 422;
                throw new Error(`Não é possível alterar o status para '${status}' sem um técnico atribuído à Ordem de Serviço.`);
            }

            order.current_status = status;
            order.timeline.push({
                status,
                timestamp: new Date(),
                location,
                notes
            });

            if (status === 'EM_DESLOCAMENTO' && location?.lat && location?.lng) {
                // Se a OS tiver endereço de destino, calcula distância e tempo estimado
                if (order.address_id) {
                    const customerAddress = await Address.findById(order.address_id);
                    if (customerAddress?.lat && customerAddress?.lng) {
                        const distKm = GeoUtils.calculateDistanceKm(location.lat, location.lng, customerAddress.lat, customerAddress.lng);
                        order.estimated_distance_km = distKm;
                        order.estimated_duration_min = GeoUtils.estimateDurationMinutes(distKm);
                    }
                }
            }

            if (status === 'CHECK_IN') {
                order.checkin_time = new Date();
                order.checkin_location = location;
            }

            await order.save();
            NotificationService.sendServiceOrderPush(order._id.toString(), status);

            // Grava Log de Auditoria para transição de status
            await AuditService.log(req, {
                action: `SERVICE_ORDER_STATUS_${status}`,
                module: 'service-orders',
                severity: 'info',
                details: {
                    order_id: order._id,
                    company_id: order.company_id,
                    new_status: status,
                    scheduled_date: order.scheduled_date
                }
            });

            const populated = await order.populate(DEFAULT_SERVICE_ORDER_POPULATE);
            const sanitized = ServiceOrderController.sanitizeServiceOrdersForUser(populated, (req as any).user?.type);

            return res.status(200).json({
                success: true,
                data: sanitized
            });
        } catch (e: any) {
            next(e);
        }
    }

    static async update(req: Request, res: Response, next: NextFunction) {
        try {
            const updateData = { ...req.body };
            // Prevent overriding critical fields directly via generic update
            delete updateData.timeline;

            if (updateData.notes !== undefined || updateData.observations !== undefined) {
                const syncedText = (updateData.observations ?? updateData.notes ?? '').toString().trim();
                updateData.observations = syncedText;
                updateData.notes = syncedText;
            }

            if (updateData.gut_gravity !== undefined || updateData.gut_urgency !== undefined || updateData.gut_trend !== undefined) {
                const g = Number(updateData.gut_gravity) || 1;
                const u = Number(updateData.gut_urgency) || 1;
                const t = Number(updateData.gut_trend) || 1;
                updateData.gut_score = g * u * t;
            }

            if (updateData.company_id === '' || updateData.company_id === 'null') updateData.company_id = null;
            if (updateData.unit_id === '' || updateData.unit_id === 'null') updateData.unit_id = null;
            if (updateData.user_id === '' || updateData.user_id === 'null') updateData.user_id = null;
            if (updateData.address_id === '' || updateData.address_id === 'null') updateData.address_id = null;

            if (updateData.collaborator_id !== undefined) {
                if (
                    updateData.collaborator_id === '' ||
                    updateData.collaborator_id === 'null' ||
                    updateData.collaborator_id === null
                ) {
                    updateData.collaborator_id = null;
                }
            } else {
                delete updateData.collaborator_id;
            }

            const order = await ServiceOrder.findByIdAndUpdate(req.params.id, updateData, {
                new: true,
                runValidators: true
            });

            if (!order) {
                req.errorStatus = 404;
                throw new Error('ServiceOrder not found');
            }

            // Grava Log de Auditoria para Atualização de Propriedades
            await AuditService.log(req, {
                action: 'SERVICE_ORDER_UPDATE',
                module: 'service-orders',
                severity: 'info',
                details: {
                    order_id: order._id,
                    company_id: order.company_id,
                    update_keys: Object.keys(updateData),
                    current_status: order.current_status
                }
            });

            const populated = await order.populate(DEFAULT_SERVICE_ORDER_POPULATE);
            const sanitized = ServiceOrderController.sanitizeServiceOrdersForUser(populated, (req as any).user?.type);

            return res.status(200).json({
                success: true,
                data: sanitized
            });
        } catch (e: any) {
            next(e);
        }
    }

    static async delete(req: Request, res: Response, next: NextFunction) {
        try {
            const order = await ServiceOrder.findByIdAndDelete(req.params.id);
            if (!order) {
                req.errorStatus = 404;
                throw new Error('ServiceOrder not found');
            }
            return res.status(200).json({
                success: true,
                data: null
            });
        } catch (e: any) {
            next(e);
        }
    }

    static async assignTechnician(req: Request, res: Response, next: NextFunction) {
        try {
            const { collaborator_id, scheduled_date } = req.body;
            const order = await ServiceOrder.findById(req.params.id);

            if (!order) {
                req.errorStatus = 404;
                throw new Error('ServiceOrder not found');
            }

            // Se já existia um técnico designado, validar a regra de 8 horas para a troca
            if (order.collaborator_id && String(order.collaborator_id) !== String(collaborator_id)) {
                if (order.scheduled_date) {
                    const now = new Date();
                    const scheduledTime = new Date(order.scheduled_date);
                    const hoursDifference = (scheduledTime.getTime() - now.getTime()) / (1000 * 60 * 60);

                    if (hoursDifference < 8) {
                        req.errorStatus = 422;
                        throw new Error('A troca de técnico só é permitida se faltar mais de 8 horas para o início do atendimento.');
                    }
                }
            }

            if (scheduled_date) {
                order.scheduled_date = new Date(scheduled_date);
            }

            const isNewAssignment = !order.collaborator_id;
            order.collaborator_id = collaborator_id || null;
            order.current_status = 'AGENDADO';
            
            order.timeline.push({
                status: 'AGENDADO',
                timestamp: new Date(),
                notes: isNewAssignment ? 'Técnico designado para a ordem de serviço.' : 'Técnico alterado pelo Super Admin.'
            });

            await order.save();
            NotificationService.sendServiceOrderPush(order._id.toString(), 'AGENDADO');

            // Grava Log de Auditoria
            await AuditService.log(req, {
                action: 'SERVICE_ORDER_ASSIGN_TECHNICIAN',
                module: 'service-orders',
                severity: 'info',
                details: {
                    order_id: order._id,
                    company_id: order.company_id,
                    collaborator_id: collaborator_id
                }
            });

            const populated = await order.populate(DEFAULT_SERVICE_ORDER_POPULATE);
            const sanitized = ServiceOrderController.sanitizeServiceOrdersForUser(populated, (req as any).user?.type);

            return res.status(200).json({
                success: true,
                data: sanitized
            });
        } catch (e: any) {
            next(e);
        }
    }

    static async acceptSchedule(req: Request, res: Response, next: NextFunction) {
        try {
            const order = await ServiceOrder.findById(req.params.id);
            if (!order) {
                req.errorStatus = 404;
                throw new Error('ServiceOrder not found');
            }

            if (order.proposed_date) {
                order.scheduled_date = order.proposed_date;
                order.proposed_date = undefined;
            }
            order.schedule_pending_client_approval = false;
            order.current_status = 'APROVADO';
            
            order.timeline.push({
                status: 'APROVADO',
                timestamp: new Date(),
                notes: 'Lojista/User confirmou e aprovou o agendamento.'
            });

            await order.save();
            NotificationService.sendServiceOrderPush(order._id.toString(), 'AGENDADO');

            const populated = await order.populate(DEFAULT_SERVICE_ORDER_POPULATE);
            const sanitized = ServiceOrderController.sanitizeServiceOrdersForUser(populated, (req as any).user?.type);

            return res.status(200).json({
                success: true,
                data: sanitized
            });
        } catch (e: any) {
            next(e);
        }
    }

    static async proposeNewSchedule(req: Request, res: Response, next: NextFunction) {
        try {
            const { new_date } = req.body;
            const order = await ServiceOrder.findById(req.params.id);
            if (!order) {
                req.errorStatus = 404;
                throw new Error('ServiceOrder not found');
            }

            order.proposed_date = new Date(new_date);
            order.schedule_pending_client_approval = true;
            order.current_status = 'SOLICITADO';
            
            order.timeline.push({
                status: 'SOLICITADO',
                timestamp: new Date(),
                notes: `Lojista/User recusou agendamento e propôs nova data: ${new Date(new_date).toLocaleString('pt-BR')}`
            });

            await order.save();
            NotificationService.sendServiceOrderPush(order._id.toString(), 'SOLICITADO');

            const populated = await order.populate(DEFAULT_SERVICE_ORDER_POPULATE);
            const sanitized = ServiceOrderController.sanitizeServiceOrdersForUser(populated, (req as any).user?.type);

            return res.status(200).json({
                success: true,
                data: sanitized
            });
        } catch (e: any) {
            next(e);
        }
    }

    static async cancelOrder(req: Request, res: Response, next: NextFunction) {
        try {
            const { reason } = req.body;
            const order = await ServiceOrder.findById(req.params.id);
            if (!order) {
                req.errorStatus = 404;
                throw new Error('ServiceOrder not found');
            }

            order.current_status = 'CANCELADO';
            order.timeline.push({
                status: 'CANCELADO',
                timestamp: new Date(),
                notes: reason ? `Ordem de serviço cancelada pelo solicitante. Motivo: ${reason}` : 'Ordem de serviço cancelada pelo solicitante.'
            });

            await order.save();
            NotificationService.sendServiceOrderPush(order._id.toString(), 'CANCELADO');

            const populated = await order.populate(DEFAULT_SERVICE_ORDER_POPULATE);
            const sanitized = ServiceOrderController.sanitizeServiceOrdersForUser(populated, (req as any).user?.type);

            return res.status(200).json({
                success: true,
                data: sanitized
            });
        } catch (e: any) {
            next(e);
        }
    }

    static async reportTransitIssue(req: Request, res: Response, next: NextFunction) {
        try {
            const { reason } = req.body;
            const order = await ServiceOrder.findById(req.params.id);
            if (!order) {
                req.errorStatus = 404;
                throw new Error('ServiceOrder not found');
            }

            order.is_transit_impeded = true;
            order.transit_issue_reason = reason;
            
            order.timeline.push({
                status: 'EM_DESLOCAMENTO',
                timestamp: new Date(),
                notes: `Técnico relatou problema no trajeto: ${reason}`
            });

            await order.save();
            NotificationService.sendServiceOrderPush(order._id.toString(), 'TRANSIT_ISSUE', reason);

            const populated = await order.populate(DEFAULT_SERVICE_ORDER_POPULATE);
            const sanitized = ServiceOrderController.sanitizeServiceOrdersForUser(populated, (req as any).user?.type);

            return res.status(200).json({
                success: true,
                data: sanitized
            });
        } catch (e: any) {
            next(e);
        }
    }

    static async resolveTransitIssue(req: Request, res: Response, next: NextFunction) {
        try {
            const order = await ServiceOrder.findById(req.params.id);
            if (!order) {
                req.errorStatus = 404;
                throw new Error('ServiceOrder not found');
            }

            order.is_transit_impeded = false;
            order.transit_issue_reason = undefined;

            order.timeline.push({
                status: 'EM_DESLOCAMENTO',
                timestamp: new Date(),
                notes: 'Problema no trajeto resolvido. Técnico continuou deslocamento.'
            });

            await order.save();
            NotificationService.sendServiceOrderPush(order._id.toString(), 'EM_DESLOCAMENTO');

            const populated = await order.populate(DEFAULT_SERVICE_ORDER_POPULATE);
            const sanitized = ServiceOrderController.sanitizeServiceOrdersForUser(populated, (req as any).user?.type);

            return res.status(200).json({
                success: true,
                data: sanitized
            });
        } catch (e: any) {
            next(e);
        }
    }

    static async reportExecutionImpediment(req: Request, res: Response, next: NextFunction) {
        try {
            const { reason } = req.body;
            const order = await ServiceOrder.findById(req.params.id);
            if (!order) {
                req.errorStatus = 404;
                throw new Error('ServiceOrder not found');
            }

            order.is_execution_impeded = true;
            order.impediment_reason = reason;

            order.timeline.push({
                status: 'EM_EXECUCAO',
                timestamp: new Date(),
                notes: `Execução impedida pelo técnico. Motivo: ${reason}`
            });

            await order.save();
            NotificationService.sendServiceOrderPush(order._id.toString(), 'EXECUTION_IMPEDIMENT', reason);

            const populated = await order.populate(DEFAULT_SERVICE_ORDER_POPULATE);
            const sanitized = ServiceOrderController.sanitizeServiceOrdersForUser(populated, (req as any).user?.type);

            return res.status(200).json({
                success: true,
                data: sanitized
            });
        } catch (e: any) {
            next(e);
        }
    }

    static async addAditive(req: Request, res: Response, next: NextFunction) {
        try {
            const { description, service_id } = req.body;
            const order = await ServiceOrder.findById(req.params.id);
            if (!order) {
                req.errorStatus = 404;
                throw new Error('ServiceOrder not found');
            }

            if (!order.aditives) {
                order.aditives = [];
            }
            order.aditives.push({
                description,
                service_id: service_id ? new Types.ObjectId(service_id) : undefined
            });

            await order.save();

            const populated = await order.populate(DEFAULT_SERVICE_ORDER_POPULATE);
            const sanitized = ServiceOrderController.sanitizeServiceOrdersForUser(populated, (req as any).user?.type);

            return res.status(200).json({
                success: true,
                data: sanitized
            });
        } catch (e: any) {
            next(e);
        }
    }

    static async checkoutOrder(req: Request, res: Response, next: NextFunction) {
        try {
            const { notes, observations, images_url } = req.body;
            const order = await ServiceOrder.findById(req.params.id);
            if (!order) {
                req.errorStatus = 404;
                throw new Error('ServiceOrder not found');
            }

            order.current_status = 'RELATORIO_CHECKOUT';
            order.notes = notes;
            order.observations = observations;
            if (images_url) {
                order.images_url = images_url;
            }
            order.checkout_time = new Date();

            order.timeline.push({
                status: 'RELATORIO_CHECKOUT',
                timestamp: new Date(),
                notes: 'Técnico preencheu o relatório e efetuou checkout. Aguardando assinatura presencial por até 10 minutos.'
            });

            await order.save();
            NotificationService.sendServiceOrderPush(order._id.toString(), 'RELATORIO_CHECKOUT');

            const populated = await order.populate(DEFAULT_SERVICE_ORDER_POPULATE);
            const sanitized = ServiceOrderController.sanitizeServiceOrdersForUser(populated, (req as any).user?.type);

            return res.status(200).json({
                success: true,
                data: sanitized
            });
        } catch (e: any) {
            next(e);
        }
    }

    static async evaluateOrder(req: Request, res: Response, next: NextFunction) {
        try {
            const { follower_signature, stars, comment, tags } = req.body;
            const order = await ServiceOrder.findById(req.params.id);
            if (!order) {
                req.errorStatus = 404;
                throw new Error('ServiceOrder not found');
            }

            order.current_status = 'CONCLUIDO';
            order.follower_signature = follower_signature;
            order.client_comment = comment;
            order.client_stars = stars ? Number(stars) : undefined;
            
            order.timeline.push({
                status: 'CONCLUIDO',
                timestamp: new Date(),
                notes: 'Ordem de serviço finalizada e assinada pelo cliente.'
            });

            await order.save();
            NotificationService.sendServiceOrderPush(order._id.toString(), 'CONCLUIDO');

            // Salva a avaliação enriquecida na collection Rating
            if (stars) {
                let companyId = order.company_id;
                if (!companyId) {
                    const matrizCompany = await Company.findOne({ is_headquarters: true });
                    if (matrizCompany) companyId = matrizCompany._id;
                }

                const rating = new Rating({
                    service_order_id: order._id,
                    company_id: companyId,
                    user_id: order.user_id,
                    collaborator_id: order.collaborator_id,
                    service_id: order.service_id,
                    stars: Number(stars),
                    comment: comment,
                    tags: Array.isArray(tags) ? tags : [],
                    show_to_technician: order.show_to_technician || false
                });
                await rating.save();
            }

            const populated = await order.populate(DEFAULT_SERVICE_ORDER_POPULATE);
            const sanitized = ServiceOrderController.sanitizeServiceOrdersForUser(populated, (req as any).user?.type);

            return res.status(200).json({
                success: true,
                data: sanitized
            });
        } catch (e: any) {
            next(e);
        }
    }

    
    static async claimOrder(req: Request, res: Response, next: NextFunction) {
        try {
            const authUser = (req as any).user;
            if (!authUser) {
                req.errorStatus = 401;
                throw new Error('Não autenticado.');
            }

            const order = await ServiceOrder.findById(req.params.id);
            if (!order) {
                req.errorStatus = 404;
                throw new Error('Ordem de serviço não encontrada.');
            }

            if (order.collaborator_id) {
                req.errorStatus = 422;
                throw new Error('Este atendimento já foi assumido por outro profissional.');
            }

            order.collaborator_id = authUser._id;
            order.current_status = 'AGENDADO';
            order.show_to_technician = true;

            order.timeline.push({
                status: 'AGENDADO',
                timestamp: new Date(),
                notes: `Chamado aceito pelo profissional ${authUser.name || 'Técnico'}.`
            });

            await order.save();
            NotificationService.sendServiceOrderPush(order._id.toString(), 'AGENDADO');

            await AuditService.log(req, {
                action: 'SERVICE_ORDER_CLAIM',
                module: 'service-orders',
                severity: 'info',
                details: {
                    order_id: order._id,
                    collaborator_id: authUser._id
                }
            });

            const populated = await order.populate(DEFAULT_SERVICE_ORDER_POPULATE);
            const sanitized = ServiceOrderController.sanitizeServiceOrdersForUser(populated, authUser.type);

            return res.status(200).json({
                success: true,
                data: sanitized
            });
        } catch (e: any) {
            next(e);
        }
    }

    private static sanitizeServiceOrdersForUser(orders: any | any[], userType: string): any {
        const hideClientPrice = userType === 'collaborator';

        const sanitizeOrder = (order: any) => {
            const doc = typeof order.toObject === 'function' ? order.toObject() : order;
            if (hideClientPrice) {
                delete doc.client_price;
                delete doc.client_price_addition;
                if (!doc.show_to_technician) {
                    delete doc.client_comment;
                    delete doc.client_stars;
                }
            }
            return doc;
        };

        if (Array.isArray(orders)) {
            return orders.map(sanitizeOrder);
        }
        return sanitizeOrder(orders);
    }
}
