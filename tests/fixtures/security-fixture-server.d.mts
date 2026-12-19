export interface SecurityFixture {
  url: string;
  port: number;
  close: () => Promise<void>;
}

export function startSecurityFixture(kind?: string, port?: number): Promise<SecurityFixture>;
