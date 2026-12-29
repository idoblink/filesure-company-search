export interface Company {
  readonly companyNumber: string;
  readonly name: string;
  readonly oldName: string;
  readonly state: string;
  readonly incorporated: string;
  readonly status: string;
  readonly paidUpCapitalInr: number;
}

export interface FilterOptions {
  readonly states: readonly string[];
  readonly statuses: readonly string[];
}
