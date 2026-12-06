// The PostgreSQL store casts a value to the field's declared type before it
// reaches the database, so one the field does not take is a client error.
export default { invalidValueStatus: 400 };
