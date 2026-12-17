import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { StatisticsService } from './statistics.service';
import { StatisticsQueryDto } from './dto/statistics-query.dto';
import { CategoryStatDto, AccountStatDto, MonthlyStatDto } from './dto/statistics-response.dto';
import { OverviewService } from './overview.service';
import { OverviewQueryDto } from './dto/overview-query.dto';
import { StatisticsOverviewDto } from './dto/overview-response.dto';
import { CurrentUser } from '../common/decorators/current-user.decorator';

@ApiTags('statistics')
@Controller('statistics')
export class StatisticsController {
  constructor(
    private statisticsService: StatisticsService,
    private overviewService: OverviewService,
  ) {}

  @Get('overview')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Summary, balance series, categories and accounts of a period',
    description: 'Data for the Statistics page: one account or all of them, with an optional comparison period. Transfers are never income or expenses.',
  })
  @ApiResponse({ status: 200, type: StatisticsOverviewDto })
  @ApiResponse({ status: 400, description: 'Invalid dates, time zone, groupBy or monthStartDay, only one compare date, or a range over 366 days' })
  @ApiResponse({ status: 404, description: 'Account not found' })
  async getOverview(@CurrentUser() user: { id: string; monthStartDay: number }, @Query() query: OverviewQueryDto): Promise<StatisticsOverviewDto> {
    return this.overviewService.getOverview(user.id, query, user.monthStartDay);
  }

  @Get('categories')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get expenses by category' })
  @ApiResponse({ status: 200, type: [CategoryStatDto] })
  async getCategoriesStats(
    @CurrentUser('id') userId: string,
    @Query() query: StatisticsQueryDto,
  ): Promise<CategoryStatDto[]> {
    return this.statisticsService.getCategoriesStats(userId, query);
  }

  @Get('accounts')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get stats by account' })
  @ApiResponse({ status: 200, type: [AccountStatDto] })
  async getAccountsStats(
    @CurrentUser('id') userId: string,
    @Query() query: StatisticsQueryDto,
  ): Promise<AccountStatDto[]> {
    return this.statisticsService.getAccountsStats(userId, query);
  }

  @Get('monthly')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get monthly stats for last 12 months' })
  @ApiResponse({ status: 200, type: [MonthlyStatDto] })
  async getMonthlyStats(
    @CurrentUser('id') userId: string,
    @Query() query: StatisticsQueryDto,
  ): Promise<MonthlyStatDto[]> {
    return this.statisticsService.getMonthlyStats(userId, query);
  }
}