export const EVENT = {
  // Demo details. Change these for a real event.
  date: 'Saturday 23 January 2027',
  gates: '6:00 pm',
  starts: '7:00 pm',
  ends: '10:00 pm',
  name: 'Headline Night',
  venue: 'Main auditorium',
  capacity: 100,
  pricePaise: 19900,
  holdMinutes: 5,
  maxSeats: 4, // per person, over all their bookings
  contact: 'veltrixaioffical@gmail.com',
}

/** Seat 45 in the database is row E, seat 5 on the map and on the ticket. */
export const seatLabel = (no: number) => `${'ABCDEFGHIJ'[Math.floor((no - 1) / 10)]}${((no - 1) % 10) + 1}`

/** "A1", "A1 and A2", "A1, A2 and A3" */
export const seatList = (nos: number[]) => nos.map(seatLabel).join(', ').replace(/, ([^,]*)$/, ' and $1')
/** "Seat A1" or "Seats A1 and A2" */
export const seatsTitle = (nos: number[]) => `${nos.length === 1 ? 'Seat' : 'Seats'} ${seatList(nos)}`
