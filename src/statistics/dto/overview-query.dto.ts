import { IsIn, IsInt, IsISO8601, Max, Min, IsNotEmpty, IsOptional, IsString, Length, Matches } from 'class-validator';
import { applyDecorators } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';

export const GROUP_BY = ['day', 'month'] as const;
export type GroupBy = (typeof GROUP_BY)[number];

/** ISO 8601 with time and offset: without an offset the date would depend on the server's time zone. */
const IsInstant = () =>
  applyDecorators(
    IsISO8601({ strict: true, strictSeparator: true }),
    Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/, {
      message: '$property must be an ISO 8601 date with time and offset, e.g. 2026-12-01T00:00:00.000Z',
    }),
  );

export class OverviewQueryDto {
  @ApiProperty({ example: '2026-12-01T00:00:00.000Z', description: 'Start of the period (included), with time and offset' })
  @IsInstant()
  from: string;

  @ApiProperty({ example: '2026-12-31T23:59:59.999Z', description: 'End of the period (included). At most 366 days after from' })
  @IsInstant()
  to: string;

  @ApiProperty({ example: '2026-11-01T00:00:00.000Z', required: false, description: 'Start of the comparison period. Send both compareFrom and compareTo, or neither' })
  @IsOptional()
  @IsInstant()
  compareFrom?: string;

  @ApiProperty({ example: '2026-11-30T23:59:59.999Z', required: false, description: 'End of the comparison period (included)' })
  @IsOptional()
  @IsInstant()
  compareTo?: string;

  @ApiProperty({ required: false, description: 'Only this account (it may be closed). Without it, every account, closed ones included' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  accountId?: string;

  @ApiProperty({ enum: GROUP_BY, example: 'day' })
  @IsIn(GROUP_BY)
  groupBy: GroupBy;

  @ApiProperty({
    example: 27,
    required: false,
    minimum: 1,
    maximum: 28,
    description:
      'groupBy=month only: day when each month starts. "2026-12" with 27 = from November 27 to December 26, in timeZone. Default: monthStartDay of the profile',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(28)
  monthStartDay?: number;

  @ApiProperty({ example: 'Europe/Lisbon', required: false, default: 'UTC', description: 'IANA time zone used to group the series' })
  @IsOptional()
  @IsString()
  timeZone?: string;

  @ApiProperty({ example: 'EUR', required: false, default: 'EUR', description: 'Only accounts in this currency. Ignored with accountId: the currency is the one of the account' })
  @IsOptional()
  @IsString()
  @Length(3, 3)
  currency?: string;
}
