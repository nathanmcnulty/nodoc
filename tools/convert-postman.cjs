// Run once per collection. Configure only the pinned converter's schema faker,
// leaving Postman's UUIDs and the runtime's random and clock APIs alone.
const faker = require("openapi-to-postmanv2/assets/json-schema-faker.js");

// Park–Miller sequence for repeatable placeholder data. A constant can stall
// generation of unique array elements. Date formats also consult the clock.
let state = 1;
faker.option({ random: () => (state = (state * 16807) % 2147483647) / 2147483647 });
const timestamp = () => "2000-01-01T00:00:00.000Z";
faker.format({
  "date-time": timestamp,
  datetime: timestamp,
  date: () => "2000-01-01",
  time: () => "00:00:00.000Z",
});

require("openapi-to-postmanv2/bin/openapi2postmanv2.js");
