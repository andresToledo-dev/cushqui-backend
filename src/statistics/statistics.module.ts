import { Module } from '@nestjs/common';
import { StatisticsController } from './statistics.controller';
import { OverviewService } from './overview.service';
import { StatisticsService } from './statistics.service';

@Module({
  controllers: [StatisticsController],
  providers: [StatisticsService, OverviewService],
  exports: [StatisticsService],
})
export class StatisticsModule {}