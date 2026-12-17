import { ApiProperty, OmitType } from '@nestjs/swagger';
import { TransactionType } from '@prisma/client';

export class OverviewChangeDto {
  @ApiProperty({ example: 50, description: 'current - previous' })
  amount: number;

  @ApiProperty({ type: Number, example: 20, nullable: true, description: '(current - previous) / |previous| * 100, one decimal. Null when previous is 0' })
  percentage: number | null;
}

export class OverviewSummaryDto {
  @ApiProperty({ example: 1000, description: 'Balance right before from' })
  openingBalance: number;

  @ApiProperty({
    example: 1650,
    description: 'Balance at to = openingBalance + income - expenses + transfersIn - transfersOut + adjustments + openings',
  })
  closingBalance: number;

  @ApiProperty({ example: 300 })
  income: number;

  @ApiProperty({ example: 200 })
  expenses: number;

  @ApiProperty({ example: 100, description: 'income - expenses' })
  net: number;

  @ApiProperty({ example: 500, description: 'Transfers between the accounts of the query are 0 on both sides' })
  transfersIn: number;

  @ApiProperty({ example: 0 })
  transfersOut: number;

  @ApiProperty({ example: 50, description: 'Signed' })
  adjustments: number;

  @ApiProperty({ example: 0 })
  openings: number;

  @ApiProperty({ example: 12, description: 'Income and expense transactions, classified or not' })
  transactionCount: number;
}

export class OverviewChangesDto {
  @ApiProperty({ type: OverviewChangeDto })
  income: OverviewChangeDto;

  @ApiProperty({ type: OverviewChangeDto })
  expenses: OverviewChangeDto;

  @ApiProperty({ type: OverviewChangeDto })
  net: OverviewChangeDto;
}

export class OverviewComparisonDto {
  @ApiProperty({ type: OverviewSummaryDto })
  summary: OverviewSummaryDto;

  @ApiProperty({ type: OverviewChangesDto })
  changes: OverviewChangesDto;
}

export class OverviewPeriodDto {
  @ApiProperty({ example: '2026-12-01', description: 'YYYY-MM-DD (day) or YYYY-MM (month), in timeZone. With monthStartDay > 1 a month is named after the month it ends in' })
  period: string;

  @ApiProperty({ example: 0 })
  income: number;

  @ApiProperty({ example: 35.5 })
  expenses: number;

  @ApiProperty({ type: Number, example: 964.5, nullable: true, description: 'Null when the period has not started yet' })
  closingBalance: number | null;
}

export class OverviewSubcategoryDto {
  @ApiProperty({ type: String, example: 'uuid', nullable: true, description: 'Null: transactions without subcategory' })
  subcategoryId: string | null;

  @ApiProperty({ type: String, example: 'Metro', nullable: true, description: 'Null when subcategoryId is null' })
  name: string | null;

  @ApiProperty({ example: 70 })
  amount: number;

  @ApiProperty({ example: 58.3, description: 'Share of its category' })
  percentage: number;

  @ApiProperty({ type: Number, example: 80, nullable: true, description: 'Null without comparison period' })
  previousAmount: number | null;

  @ApiProperty({ type: OverviewChangeDto, nullable: true, description: 'Null without comparison period' })
  change: OverviewChangeDto | null;
}

export class OverviewCategoryDto {
  @ApiProperty({ enum: TransactionType, example: TransactionType.EXPENSE })
  type: TransactionType;

  @ApiProperty({ type: String, example: 'uuid', nullable: true, description: 'Null: unclassified transactions' })
  categoryId: string | null;

  @ApiProperty({ type: String, example: 'Transporte', nullable: true, description: 'Null when categoryId is null' })
  name: string | null;

  @ApiProperty({ example: 120 })
  amount: number;

  @ApiProperty({ example: 60, description: 'Share of the total of its type' })
  percentage: number;

  @ApiProperty({ type: Number, example: 80, nullable: true, description: 'Null without comparison period' })
  previousAmount: number | null;

  @ApiProperty({ type: OverviewChangeDto, nullable: true, description: 'Null without comparison period' })
  change: OverviewChangeDto | null;

  @ApiProperty({ type: [OverviewSubcategoryDto] })
  subcategories: OverviewSubcategoryDto[];
}

/** Same amounts as the summary, for one account. */
export class OverviewAccountDto extends OmitType(OverviewSummaryDto, ['transactionCount', 'transfersIn', 'transfersOut'] as const) {
  @ApiProperty({ example: 'uuid' })
  accountId: string;

  @ApiProperty({ example: 'Cuenta C' })
  name: string;

  @ApiProperty({ example: true, description: 'False: closed account' })
  isActive: boolean;

  @ApiProperty({ example: 650, description: 'closingBalance - openingBalance' })
  change: number;

  @ApiProperty({ example: 500, description: 'Includes the transfers from other accounts of the user, which are 0 in the summary' })
  transfersIn: number;

  @ApiProperty({ example: 0, description: 'Includes the transfers to other accounts of the user, which are 0 in the summary' })
  transfersOut: number;
}

export class StatisticsOverviewDto {
  @ApiProperty({ example: 'EUR' })
  currency: string;

  @ApiProperty({ type: OverviewSummaryDto })
  summary: OverviewSummaryDto;

  @ApiProperty({ type: OverviewComparisonDto, nullable: true, description: 'Null without comparison period' })
  comparison: OverviewComparisonDto | null;

  @ApiProperty({ type: [OverviewPeriodDto], description: 'One item per day or month of the range, with zeros when nothing happened' })
  series: OverviewPeriodDto[];

  @ApiProperty({ type: [OverviewCategoryDto], description: 'EXPENSE and INCOME, by amount descending' })
  categories: OverviewCategoryDto[];

  @ApiProperty({
    type: [OverviewAccountDto],
    nullable: true,
    description:
      'Every account of the currency, by change descending, only for the main period. Closed accounts only with activity or balance in it. Null with accountId',
  })
  accounts: OverviewAccountDto[] | null;
}
