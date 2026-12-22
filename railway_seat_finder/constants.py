HOME_URL = "https://www.irctc.co.in/nget/train-search"
API_BASE_URL = "https://www.irctc.co.in/eticketing/protected/mapps1"

TRAINS_URL = f"{API_BASE_URL}/altAvlEnq/TC"
SCHEDULE_URL_TEMPLATE = (
    f"{API_BASE_URL}/trnscheduleenquiry/{{train_no}}"
    "?journeyDate={date}&startingStationCode={from_stn}"
)
AVAILABILITY_URL_TEMPLATE = (
    f"{API_BASE_URL}/avlFarenquiry/"
    "{train_no}/{date}/{from_stn}/{to_stn}/{travel_class}/{quota}/N"
)
