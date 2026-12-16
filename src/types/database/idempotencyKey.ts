export type IdempotencyKey = {
	key: string;
	request_fingerprint: string;
	response_status: number;
	response_content_type: string;
	response_body: string;
	created_at: string | Date;
};

export type IdempotencyKeyInsert = Omit<IdempotencyKey, 'created_at'>;

export type StoredResponse = Pick<
	IdempotencyKey,
	'response_status' | 'response_content_type' | 'response_body'
>;
