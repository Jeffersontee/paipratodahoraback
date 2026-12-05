import { body, param } from 'express-validator';
import { ValidatorMiddleware } from '../middlewares/global/validator.middleware';

export class ServiceOrderValidator {
    static create() {
        return [
            body('company_id', 'O ID da empresa deve ser um ID válido.').optional({ nullable: true }).isMongoId(),
            body('unit_id', 'O ID da unidade deve ser um ID válido.').optional({ nullable: true }).isMongoId(),
            body('service_id', 'O ID do serviço deve ser um ID válido.').optional({ nullable: true }).customSanitizer(val => {
                if (!val || val === 'default_serv' || val === '' || val === 'null' || (typeof val === 'string' && val.length !== 24)) return null;
                return val;
            }),
            
            // Sanitizer personalizado para converter strings vazias ou strings "null" de colaborador em null do MongoDB
            body('collaborator_id')
                .optional({ nullable: true })
                .customSanitizer(value => {
                    if (value === '' || value === 'null' || value === null || value === undefined || (typeof value === 'string' && value.length !== 24)) {
                        return null;
                    }
                    return value;
                }),

            body('scheduled_date', 'Data de agendamento inválida.').optional({ nullable: true }),
            ValidatorMiddleware.checkError
        ];
    }

    static update() {
        return [
            param('id', 'O ID da ordem de serviço enviado é inválido.').isMongoId(),
            body('company_id', 'O ID da empresa deve ser um ID válido.').optional({ nullable: true }).isMongoId(),
            body('unit_id', 'O ID da unidade deve ser um ID válido.').optional({ nullable: true }).isMongoId(),
            body('user_id', 'O ID do cliente deve ser um ID válido.').optional({ nullable: true }).isMongoId(),
            body('address_id', 'O ID do endereço deve ser um ID válido.').optional({ nullable: true }).isMongoId(),
            body('service_id', 'O ID do serviço deve ser um ID válido.').optional({ nullable: true }).customSanitizer(val => {
                if (!val || val === 'default_serv' || val === '' || val === 'null' || (typeof val === 'string' && val.length !== 24)) return null;
                return val;
            }),
            
            // Sanitizer para o update
            body('collaborator_id')
                .optional({ nullable: true })
                .customSanitizer(value => {
                    if (value === undefined) {
                        return undefined;
                    }
                    if (value === '' || value === 'null' || value === null) {
                        return null;
                    }
                    return value;
                }),

            ValidatorMiddleware.checkError
        ];
    }
}
