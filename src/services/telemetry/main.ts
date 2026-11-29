import 'reflect-metadata';
import { bootstrapService } from '../../shared/bootstrap';
import { TelemetryModule } from './telemetry.module';

bootstrapService(TelemetryModule, 3002, 'Telemetry API');
