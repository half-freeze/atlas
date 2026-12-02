// Cities for the prayer-times and weather tiles: pick from the list (type to search) and the country fills in.
// [city, country]. Aladhan accepts these English names. Any city not listed can still be typed.
const MY = ['Kuala Lumpur', 'Putrajaya', 'Shah Alam', 'Petaling Jaya', 'Subang Jaya', 'Klang', 'Kajang', 'Seremban', 'Nilai', 'Melaka', 'Johor Bahru', 'Batu Pahat', 'Muar', 'Kluang', 'Kota Tinggi', 'Kuantan', 'Temerloh', 'Bentong', 'Kuala Terengganu', 'Kemaman', 'Dungun', 'Kota Bharu', 'Pasir Mas', 'Ipoh', 'Taiping', 'Teluk Intan', 'Sitiawan', 'George Town', 'Butterworth', 'Bukit Mertajam', 'Alor Setar', 'Sungai Petani', 'Kulim', 'Langkawi', 'Kangar', 'Kota Kinabalu', 'Sandakan', 'Tawau', 'Lahad Datu', 'Labuan', 'Kuching', 'Miri', 'Sibu', 'Bintulu'];
const OTHER = {
  Singapore: ['Singapore'],
  Brunei: ['Bandar Seri Begawan'],
  Indonesia: ['Jakarta', 'Surabaya', 'Bandung', 'Medan', 'Semarang', 'Yogyakarta', 'Makassar', 'Palembang', 'Pekanbaru', 'Batam', 'Banda Aceh', 'Denpasar'],
  Thailand: ['Bangkok', 'Hat Yai', 'Pattani', 'Yala', 'Narathiwat', 'Chiang Mai', 'Phuket'],
  Philippines: ['Manila', 'Cebu', 'Davao', 'Zamboanga', 'Cotabato', 'Marawi'],
  'Saudi Arabia': ['Makkah', 'Madinah', 'Riyadh', 'Jeddah', 'Dammam'],
  'United Arab Emirates': ['Dubai', 'Abu Dhabi', 'Sharjah'],
  Qatar: ['Doha'], Kuwait: ['Kuwait City'], Bahrain: ['Manama'], Oman: ['Muscat'], Jordan: ['Amman'], Egypt: ['Cairo', 'Alexandria'],
  Turkey: ['Istanbul', 'Ankara', 'Izmir'], Morocco: ['Casablanca', 'Rabat', 'Marrakesh'], Tunisia: ['Tunis'], Algeria: ['Algiers'],
  Pakistan: ['Karachi', 'Lahore', 'Islamabad'], India: ['Delhi', 'Mumbai', 'Hyderabad', 'Bangalore', 'Chennai', 'Kolkata'], Bangladesh: ['Dhaka', 'Chittagong'],
  'Sri Lanka': ['Colombo'], Maldives: ['Male'], Iran: ['Tehran'], Iraq: ['Baghdad'],
  'United Kingdom': ['London', 'Birmingham', 'Manchester', 'Leeds', 'Glasgow'], Ireland: ['Dublin'], France: ['Paris', 'Marseille', 'Lyon'],
  Germany: ['Berlin', 'Hamburg', 'Munich', 'Frankfurt', 'Cologne'], Netherlands: ['Amsterdam', 'Rotterdam'], Belgium: ['Brussels'],
  Spain: ['Madrid', 'Barcelona'], Italy: ['Rome', 'Milan'], Sweden: ['Stockholm'], Norway: ['Oslo'], Denmark: ['Copenhagen'],
  'United States': ['New York', 'Los Angeles', 'Chicago', 'Houston', 'Dallas', 'Washington', 'San Francisco', 'Seattle', 'Detroit'],
  Canada: ['Toronto', 'Montreal', 'Vancouver', 'Calgary', 'Ottawa'], Australia: ['Sydney', 'Melbourne', 'Brisbane', 'Perth', 'Adelaide'],
  'New Zealand': ['Auckland', 'Wellington'], Japan: ['Tokyo', 'Osaka'], 'South Korea': ['Seoul'], China: ['Beijing', 'Shanghai', 'Guangzhou'],
  'Hong Kong': ['Hong Kong'], Taiwan: ['Taipei'], Vietnam: ['Hanoi', 'Ho Chi Minh City'], Cambodia: ['Phnom Penh'], Myanmar: ['Yangon'],
  'South Africa': ['Johannesburg', 'Cape Town', 'Durban'], Nigeria: ['Lagos', 'Abuja', 'Kano'], Kenya: ['Nairobi'],
};
export const CITIES = [...MY.map(c => [c, 'Malaysia']), ...Object.entries(OTHER).flatMap(([k, list]) => list.map(c => [c, k]))];
export const COUNTRIES = [...new Set(CITIES.map(c => c[1]))].sort();
// The calculation method people in that country normally use (Aladhan method ids).
export const PRAYER_METHOD_FOR = { Malaysia: 17, Singapore: 11, Indonesia: 20, Brunei: 17, 'Saudi Arabia': 4, Turkey: 13, Egypt: 5, Pakistan: 1, India: 1, Bangladesh: 1, 'United States': 2, Canada: 2 };
export const findCity = (name) => CITIES.find(c => c[0].toLowerCase() === String(name || '').trim().toLowerCase()) || null;
